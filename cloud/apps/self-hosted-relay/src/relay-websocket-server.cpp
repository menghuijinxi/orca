#include "relay-websocket-server.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <ctime>
#include <stdexcept>
#include <string_view>
#include <utility>

#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <nlohmann/json.hpp>
#include <CredentialSecurity.h>

namespace
{
namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace websocket = beast::websocket;
using Tcp = asio::ip::tcp;
using Json = nlohmann::json;
using WebSocket = websocket::stream<beast::tcp_stream>;

constexpr std::size_t kMaxActiveConnections = 64;
constexpr std::size_t kMaxClientsPerHost = 16;
constexpr std::size_t kMaxSignalMessageBytes = 64 * 1024;

std::string PathFromTarget(const std::string& target)
{
    const auto query = target.find('?');
    return target.substr(0, query);
}

bool ReadAuthFrame(WebSocket& socket, std::string& hostId,
                   std::string& loginCode, std::string& deviceName, std::string& role,
                   std::string& sessionId, std::string& guestToken, std::string& publicKey)
{
    beast::flat_buffer buffer;
    socket.read(buffer);
    if (socket.got_binary() || buffer.size() > 4096)
    {
        return false;
    }
    const auto frame = beast::buffers_to_string(buffer.data());
    const auto body = Json::parse(frame);
    role = body.at("type").get<std::string>();
    hostId = body.at("hostId").get<std::string>();
    deviceName = body.at("deviceName").get<std::string>();
    sessionId = body.value("sessionId", std::string());
    if (role == "host-auth" && body.contains("publicKeyB64"))
    {
        publicKey = body.at("publicKeyB64").get<std::string>();
        auto digest = auth::CredentialSecurity::Sha256HexUpper(publicKey);
        std::transform(digest.begin(), digest.end(), digest.begin(), [](unsigned char value) {
            return value >= 'A' && value <= 'F' ? value + 32 : value;
        });
        if (publicKey.size() != 44 || hostId != "orca-" + digest)
        {
            return false;
        }
    }
    if (role == "client-auth" && body.contains("pairingToken"))
    {
        guestToken = body.at("pairingToken").get<std::string>();
        if (guestToken.size() != 64 || body.contains("loginCode"))
        {
            return false;
        }
    }
    else
    {
        loginCode = body.at("loginCode").get<std::string>();
    }
    return !deviceName.empty() && deviceName.size() <= 256 && deviceName.find('\0') == std::string::npos &&
           ((role == "host-auth" && body.size() == (publicKey.empty() ? 4 : 5)) ||
            (role == "client-auth" && body.size() == 5));
}

bool IsControlMessage(const Json& body, const std::string& type, bool host)
{
    if (type == "keepalive")
    {
        return body.size() == 1;
    }
    if (type == "offer" || type == "answer")
    {
        const auto& sdp = body.at("sdp").get_ref<const std::string&>();
        return body.size() == 3 && host == (type == "answer") &&
               sdp.size() <= 32768 && sdp.rfind("v=0", 0) == 0 &&
               sdp.find("\nm=application ") != std::string::npos &&
               sdp.find("webrtc-datachannel") != std::string::npos &&
               sdp.find(" typ relay") == std::string::npos;
    }
    if (type == "ice-candidate")
    {
        const auto& candidate = body.at("candidate").get_ref<const std::string&>();
        const auto& mid = body.at("sdpMid").get_ref<const std::string&>();
        return body.size() == 4 && mid.size() <= 64 && candidate.size() <= 1024 &&
               candidate.rfind("candidate:", 0) == 0 &&
               candidate.find_first_of("\r\n") == std::string::npos &&
               candidate.find(" typ relay") == std::string::npos &&
               (candidate.find(" typ host") != std::string::npos ||
                candidate.find(" typ srflx") != std::string::npos ||
                candidate.find(" typ prflx") != std::string::npos);
    }
    return body.size() == 2;
}

bool IsValidSessionId(const std::string& value)
{
    return value.size() >= 16 && value.size() <= 128 &&
           std::all_of(value.begin(), value.end(), [](unsigned char character) {
               return (character >= 'a' && character <= 'z') ||
                      (character >= 'A' && character <= 'Z') ||
                      (character >= '0' && character <= '9') ||
                      character == '-' || character == '_';
           });
}

template <typename PeerType>
void SendJson(const std::shared_ptr<PeerType>& peer, const Json& body)
{
    peer->WriteSignal(body.dump());
}
}

bool RelayWebSocketServer::Peer::NegotiationBudget::Allow(const std::string& type, std::size_t size)
{
    if (type == "direct-close")
    {
        return true;
    }
    if (type == "offer" || type == "answer")
    {
        if (descriptionSent)
        {
            return false;
        }
        descriptionSent = true;
    }
    bytes += size;
    return ++messages <= 132 && bytes <= kMaxSignalMessageBytes;
}

bool RelayWebSocketServer::Peer::WriteSignal(const std::string& data)
{
    std::lock_guard<std::mutex> lock(writeMutex);
    if (!active)
    {
        return false;
    }
    try
    {
        socket->binary(false);
        socket->write(asio::buffer(data));
        return true;
    }
    catch (...)
    {
        active = false;
        return false;
    }
}

void RelayWebSocketServer::Peer::MarkInactive()
{
    std::lock_guard<std::mutex> lock(writeMutex);
    active = false;
}

RelayWebSocketServer::RelayWebSocketServer(
    std::string bindAddress, unsigned short port, Authenticate authenticate,
    RegisterHostOwner registerHost, AuthorizeClient authorizeClient, AuthorizeGuest authorizeGuest, Audit audit)
    : bindAddress_(std::move(bindAddress)), port_(port), authenticate_(std::move(authenticate)),
      registerHost_(std::move(registerHost)), authorizeClient_(std::move(authorizeClient)),
      authorizeGuest_(std::move(authorizeGuest)), audit_(std::move(audit)),
      acceptor_(ioContext_)
{
    if (!authenticate_ || !registerHost_ || !authorizeClient_ || !authorizeGuest_)
    {
        throw std::invalid_argument("Relay authentication callback is required");
    }
}

RelayWebSocketServer::~RelayWebSocketServer()
{
    Stop();
}

void RelayWebSocketServer::Start()
{
    if (running_.exchange(true))
    {
        return;
    }
    const auto address = asio::ip::make_address(bindAddress_);
    const Tcp::endpoint endpoint(address, port_);
    acceptor_.open(endpoint.protocol());
    acceptor_.set_option(asio::socket_base::reuse_address(true));
    acceptor_.bind(endpoint);
    acceptor_.listen(asio::socket_base::max_listen_connections);
    acceptThread_ = std::thread([this] { AcceptLoop(); });
}

void RelayWebSocketServer::Stop()
{
    if (!running_.exchange(false))
    {
        return;
    }
    boost::system::error_code ignored;
    acceptor_.cancel(ignored);
    acceptor_.close(ignored);
    if (acceptThread_.joinable())
    {
        acceptThread_.join();
    }
    {
        std::lock_guard<std::mutex> lock(peersMutex_);
        for (const auto& weakPeer : peers_)
        {
            if (const auto peer = weakPeer.lock())
            {
                peer->MarkInactive();
                boost::system::error_code closeError;
                peer->socket->next_layer().socket().cancel(closeError);
                peer->socket->next_layer().socket().close(closeError);
            }
        }
        peers_.clear();
    }
    std::lock_guard<std::mutex> lock(workerMutex_);
    for (auto& worker : workers_)
    {
        if (worker.thread.joinable())
        {
            worker.thread.join();
        }
    }
    workers_.clear();
}

std::vector<RelayWebSocketServer::OnlineHost>
RelayWebSocketServer::GetOnlineHosts(std::int64_t owner) const
{
    std::lock_guard<std::mutex> lock(hostsMutex_);
    std::vector<OnlineHost> result;
    for (const auto& [hostId, host] : hosts_)
    {
        const auto peer = host.peer.lock();
        if (peer && peer->active && !peer->publicKeyB64.empty() && (owner == 0 || host.userId == owner))
        {
            result.push_back({hostId, peer->deviceName, peer->publicKeyB64});
        }
    }
    return result;
}

void RelayWebSocketServer::RevokeViewer(const std::string& hostId, std::int64_t viewerUserId,
                                        const std::string& guestProof)
{
    std::vector<std::shared_ptr<Peer>> revoked;
    std::shared_ptr<Peer> host;
    {
        std::lock_guard<std::mutex> lock(hostsMutex_);
        const auto found = hosts_.find(hostId);
        if (found == hosts_.end())
        {
            return;
        }
        host = found->second.peer.lock();
        auto& clients = found->second.clients;
        clients.erase(std::remove_if(clients.begin(), clients.end(), [&](const auto& client) {
                          const auto peer = client.lock();
                          if (!peer)
                          {
                              return true;
                          }
                          if (peer->userId == viewerUserId &&
                              (viewerUserId > 0 || peer->grant == "guest:" + guestProof))
                          {
                              revoked.push_back(peer);
                              return true;
                          }
                          return false;
                      }),
                      clients.end());
    }
    for (const auto& peer : revoked)
    {
        peer->MarkInactive();
        boost::system::error_code ignored;
        peer->socket->next_layer().socket().cancel(ignored);
        peer->socket->next_layer().socket().close(ignored);
        if (host)
        {
            SendJson(host, {{"type", "signal"},
                            {"message", {{"type", "direct-close"}, {"sessionId", peer->sessionId}}}});
        }
    }
}

void RelayWebSocketServer::AcceptLoop()
{
    while (running_)
    {
        boost::system::error_code error;
        Tcp::socket socket(ioContext_);
        acceptor_.accept(socket, error);
        if (error)
        {
            if (running_)
            {
                continue;
            }
            return;
        }
        std::lock_guard<std::mutex> lock(workerMutex_);
        for (auto it = workers_.begin(); it != workers_.end();)
        {
            if (it->done->load())
            {
                if (it->thread.joinable())
                {
                    it->thread.join();
                }
                it = workers_.erase(it);
            }
            else
            {
                ++it;
            }
        }
        if (workers_.size() >= kMaxActiveConnections)
        {
            boost::system::error_code ignored;
            socket.close(ignored);
            continue;
        }
        auto done = std::make_shared<std::atomic<bool>>(false);
        workers_.push_back(
            {std::thread([this, socket = std::move(socket), done]() mutable {
                 HandleConnection(std::move(socket));
                 done->store(true);
             }),
             std::move(done)});
    }
}

void RelayWebSocketServer::HandleConnection(Tcp::socket socket)
{
    auto webSocket = std::make_shared<WebSocket>(beast::tcp_stream(std::move(socket)));
    webSocket->next_layer().expires_after(std::chrono::seconds(10));
    beast::flat_buffer requestBuffer;
    http::request<http::string_body> request;
    try
    {
        http::read(webSocket->next_layer(), requestBuffer, request);
        const auto path = PathFromTarget(std::string(request.target()));
        std::string role;
        std::string hostId;
        if (path.rfind("/v1/signal/host/", 0) == 0)
        {
            role = "host-auth";
            hostId = path.substr(16);
        }
        else if (path.rfind("/v1/signal/client/", 0) == 0)
        {
            role = "client-auth";
            hostId = path.substr(18);
        }
        else
        {
            return;
        }
        if (hostId.empty() || hostId.size() > 128)
        {
            return;
        }
        websocket::stream_base::timeout timeout;
        timeout.handshake_timeout = std::chrono::seconds(10);
        timeout.idle_timeout = std::chrono::seconds(10);
        timeout.keep_alive_pings = true;
        webSocket->set_option(timeout);
        webSocket->read_message_max(kMaxSignalMessageBytes);
        webSocket->accept(request);
        webSocket->next_layer().expires_never();

        std::string frameHostId;
        std::string loginCode;
        std::string deviceName;
        std::string authRole;
        std::string sessionId;
        std::string guestToken;
        std::string publicKey;
        if (!ReadAuthFrame(*webSocket, frameHostId, loginCode, deviceName, authRole, sessionId,
                           guestToken, publicKey) ||
            authRole != role || frameHostId != hostId)
        {
            webSocket->close(websocket::close_code::policy_error);
            return;
        }
        if ((role == "client-auth" && !IsValidSessionId(sessionId)) ||
            (role == "host-auth" && !sessionId.empty()))
        {
            webSocket->close(websocket::close_code::policy_error);
            return;
        }

        const auto userId = guestToken.empty() ? authenticate_(loginCode, deviceName) : 0;
        if (userId <= 0 && guestToken.empty())
        {
            webSocket->close(websocket::close_code::policy_error);
            return;
        }
        timeout.idle_timeout = std::chrono::minutes(10);
        webSocket->set_option(timeout);
        auto peer = std::make_shared<Peer>();
        peer->userId = userId;
        peer->deviceName = deviceName;
        peer->role = role == "host-auth" ? "host" : "viewer";
        peer->hostId = hostId;
        peer->sessionId = sessionId;
        peer->publicKeyB64 = publicKey;
        peer->connectedAt = static_cast<std::int64_t>(std::time(nullptr));
        peer->socket = webSocket;
        {
            std::lock_guard<std::mutex> lock(peersMutex_);
            peers_.erase(std::remove_if(peers_.begin(), peers_.end(),
                                        [](const auto& peer) { return peer.expired(); }),
                         peers_.end());
            peers_.push_back(peer);
        }

        if (role == "host-auth")
        {
            if (!registerHost_(userId, hostId, deviceName) || !RegisterHost(hostId, peer))
            {
                SendJson(peer, {{"type", "relay-hello"}, {"ok", false}, {"code", "host_owned"}});
                webSocket->close(websocket::close_code::policy_error);
                return;
            }
            SendJson(peer, {{"type", "relay-hello"},
                            {"ok", true},
                            {"hostId", hostId},
                            {"transport", "direct-only"},
                            {"serverDataRelay", false}});
            if (audit_)
            {
                audit_(userId, "host_signal_connected", deviceName + " " + hostId);
            }
            HandleHostSignal(hostId, peer);
            RemoveHost(hostId, peer);
        }
        else
        {
            const auto permitted = [&] {
                if (guestToken.empty())
                {
                    return authorizeClient_(userId, hostId);
                }
                const auto proof = authorizeGuest_(hostId, guestToken, deviceName);
                if (proof.empty())
                {
                    return false;
                }
                peer->grant = "guest:" + proof;
                return true;
            };
            if (!permitted())
            {
                SendJson(peer, {{"type", "relay-hello"}, {"ok", false}, {"code", "pair_required"}});
                webSocket->close(websocket::close_code::policy_error);
                return;
            }
            auto host = FindHost(hostId);
            if (!host)
            {
                SendJson(peer, {{"type", "relay-hello"}, {"ok", false}, {"code", "host_offline"}});
                webSocket->close(websocket::close_code::policy_error);
                return;
            }
            {
                std::lock_guard<std::mutex> lock(hostsMutex_);
                auto found = hosts_.find(hostId);
                if (found == hosts_.end() || found->second.peer.lock() != host || !permitted())
                {
                    webSocket->close(websocket::close_code::policy_error);
                    return;
                }
                if (userId == host->userId)
                {
                    peer->grant = "owner:" + std::to_string(userId);
                }
                auto& clients = found->second.clients;
                clients.erase(std::remove_if(clients.begin(), clients.end(),
                                             [](const auto& client) { return client.expired(); }),
                              clients.end());
                if (std::any_of(clients.begin(), clients.end(), [&](const auto& client) {
                        const auto connected = client.lock();
                        return connected && connected->sessionId == sessionId;
                    }))
                {
                    SendJson(peer, {{"type", "relay-hello"}, {"ok", false},
                                    {"code", "session_exists"}});
                    webSocket->close(websocket::close_code::policy_error);
                    return;
                }
                if (clients.size() >= kMaxClientsPerHost)
                {
                    SendJson(peer, {{"type", "relay-hello"}, {"ok", false}, {"code", "host_full"}});
                    webSocket->close(websocket::close_code::policy_error);
                    return;
                }
                clients.push_back(peer);
            }
            SendJson(peer, {{"type", "relay-hello"},
                            {"ok", true},
                            {"hostId", hostId},
                            {"sessionId", sessionId},
                            {"transport", "direct-only"},
                            {"serverDataRelay", false}});
            if (audit_)
            {
                audit_(userId, "viewer_signal_connected", deviceName + " " + hostId);
            }
            HandleClientSignal(hostId, peer);
            RemoveClient(hostId, peer);
        }
    }
    catch (const std::exception&)
    {
        try
        {
            webSocket->next_layer().socket().shutdown(Tcp::socket::shutdown_both);
            webSocket->next_layer().socket().close();
        }
        catch (...)
        {
        }
    }
}

void RelayWebSocketServer::SendDirectOnlyError(const std::shared_ptr<Peer>& peer,
                                               const char* code)
{
    SendJson(peer, {{"type", "relay-error"},
                    {"ok", false},
                    {"code", code},
                    {"serverDataRelay", false}});
    peer->MarkInactive();
    boost::system::error_code ignored;
    peer->socket->close(websocket::close_code::policy_error, ignored);
}

bool RelayWebSocketServer::ReadAndValidateSignal(const std::shared_ptr<Peer>& peer,
                                                 std::string& signal)
{
    beast::flat_buffer buffer;
    peer->socket->read(buffer);
    if (peer->socket->got_binary())
    {
        SendDirectOnlyError(peer, "binary_data_relay_disabled");
        return false;
    }
    signal = beast::buffers_to_string(buffer.data());
    if (signal.size() > kMaxSignalMessageBytes)
    {
        SendDirectOnlyError(peer, "signal_message_too_large");
        return false;
    }
    try
    {
        const auto body = Json::parse(signal);
        const auto type = body.at("type").get<std::string>();
        static constexpr std::array<std::string_view, 7> allowedTypes = {
            "offer", "answer", "ice-candidate", "ice-complete",
            "direct-ready", "direct-close", "keepalive"};
        if (std::find(allowedTypes.begin(), allowedTypes.end(), type) == allowedTypes.end())
        {
            SendDirectOnlyError(peer, "unsupported_signal_type");
            return false;
        }
        if (!IsControlMessage(body, type, peer->sessionId.empty()))
        {
            SendDirectOnlyError(peer, "invalid_control_message");
            return false;
        }
        if (type != "keepalive")
        {
            const auto sessionId = body.value("sessionId", std::string());
            if (!IsValidSessionId(sessionId))
            {
                SendDirectOnlyError(peer, "invalid_session_id");
                return false;
            }
            if (!peer->sessionId.empty() && peer->sessionId != sessionId)
            {
                SendDirectOnlyError(peer, "session_id_mismatch");
                return false;
            }
        }
    }
    catch (const std::exception&)
    {
        SendDirectOnlyError(peer, "invalid_signal");
        return false;
    }
    return true;
}

void RelayWebSocketServer::HandleHostSignal(const std::string& hostId,
                                            const std::shared_ptr<Peer>& peer)
{
    try
    {
        while (running_)
        {
            std::string signal;
            if (!ReadAndValidateSignal(peer, signal))
            {
                return;
            }

            const auto body = Json::parse(signal);
            if (body.at("type").get<std::string>() == "keepalive")
            {
                continue;
            }
            const auto client = FindClient(hostId, body.at("sessionId").get<std::string>());
            if (client)
            {
                const auto type = body.at("type").get<std::string>();
                if (type == "direct-ready")
                {
                    client->peerSecureReady.store(true);
                    if (client->secureReady.load() && !client->readyLogged.exchange(true) && audit_)
                    {
                        audit_(client->userId, "p2p_connected",
                               client->deviceName + " " + hostId + " " + client->sessionId);
                    }
                }
                else if (type == "direct-close")
                {
                    client->secureReady.store(false);
                    client->peerSecureReady.store(false);
                    if (client->readyLogged.exchange(false) && audit_)
                    {
                        audit_(client->userId, "p2p_disconnected",
                               client->deviceName + " " + hostId + " " + client->sessionId);
                    }
                }
                if (!client->fromHost.Allow(type, signal.size()))
                {
                    SendDirectOnlyError(peer, "negotiation_limit");
                    return;
                }
                SendJson(client, {{"type", "signal"},
                                  {"fromDevice", peer->deviceName},
                                  {"message", body}});
                if (type == "direct-close")
                {
                    boost::system::error_code ignored;
                    client->socket->next_layer().socket().shutdown(Tcp::socket::shutdown_both, ignored);
                }
            }
        }
    }
    catch (const std::exception&)
    {
        peer->MarkInactive();
    }
}

void RelayWebSocketServer::HandleClientSignal(const std::string& hostId,
                                              const std::shared_ptr<Peer>& peer)
{
    try
    {
        while (running_)
        {
            std::string signal;
            if (!ReadAndValidateSignal(peer, signal))
            {
                return;
            }
            const auto body = Json::parse(signal);
            if (body.at("type").get<std::string>() == "keepalive")
            {
                continue;
            }
            const auto type = body.at("type").get<std::string>();
            if (type == "direct-close")
            {
                return;
            }
            if (type == "direct-ready")
            {
                peer->secureReady.store(true);
                if (peer->peerSecureReady.load() && !peer->readyLogged.exchange(true) && audit_)
                {
                    audit_(peer->userId, "p2p_connected",
                           peer->deviceName + " " + hostId + " " + peer->sessionId);
                }
            }
            else if (type == "direct-close")
            {
                peer->secureReady.store(false);
                peer->peerSecureReady.store(false);
                if (peer->readyLogged.exchange(false) && audit_)
                {
                    audit_(peer->userId, "p2p_disconnected",
                           peer->deviceName + " " + hostId + " " + peer->sessionId);
                }
            }
            if (!peer->fromViewer.Allow(type, signal.size()))
            {
                SendDirectOnlyError(peer, "negotiation_limit");
                return;
            }
            const auto host = FindHost(hostId);
            if (!host)
            {
                break;
            }
            SendJson(host, {{"type", "signal"},
                            {"fromDevice", peer->deviceName},
                            {"grant", peer->grant},
                            {"message", body}});
        }
    }
    catch (const std::exception&)
    {
        peer->MarkInactive();
    }
}

bool RelayWebSocketServer::RegisterHost(const std::string& hostId, const std::shared_ptr<Peer>& peer)
{
    std::lock_guard<std::mutex> lock(hostsMutex_);
    auto& host = hosts_[hostId];
    if (host.userId != 0 && host.userId != peer->userId)
    {
        return false;
    }
    host.userId = peer->userId;
    host.peer = peer;
    return true;
}

std::shared_ptr<RelayWebSocketServer::Peer> RelayWebSocketServer::FindHost(
    const std::string& hostId)
{
    std::lock_guard<std::mutex> lock(hostsMutex_);
    const auto found = hosts_.find(hostId);
    if (found == hosts_.end())
    {
        return nullptr;
    }
    return found->second.peer.lock();
}

std::shared_ptr<RelayWebSocketServer::Peer> RelayWebSocketServer::FindClient(
    const std::string& hostId, const std::string& sessionId)
{
    std::lock_guard<std::mutex> lock(hostsMutex_);
    const auto found = hosts_.find(hostId);
    if (found == hosts_.end())
    {
        return nullptr;
    }
    for (const auto& weakClient : found->second.clients)
    {
        if (const auto client = weakClient.lock(); client && client->sessionId == sessionId)
        {
            return client;
        }
    }
    return nullptr;
}

void RelayWebSocketServer::RemoveHost(const std::string& hostId, const std::shared_ptr<Peer>& peer)
{
    std::vector<std::shared_ptr<Peer>> clients;
    bool removed = false;
    {
        std::lock_guard<std::mutex> lock(hostsMutex_);
        const auto found = hosts_.find(hostId);
        if (found != hosts_.end() && found->second.peer.lock() == peer)
        {
            removed = true;
            for (const auto& weakClient : found->second.clients)
            {
                if (const auto client = weakClient.lock())
                {
                    clients.push_back(client);
                }
            }
            hosts_.erase(found);
        }
    }
    if (audit_ && removed)
    {
        audit_(peer->userId, "host_signal_disconnected", peer->deviceName + " " + hostId);
    }
    for (const auto& client : clients)
    {
        if (audit_)
        {
            audit_(client->userId, "viewer_signal_disconnected",
                   client->deviceName + " " + hostId + " " + client->sessionId);
            if (client->readyLogged.exchange(false))
            {
                audit_(client->userId, "p2p_disconnected",
                       client->deviceName + " " + hostId + " " + client->sessionId);
            }
        }
        client->secureReady.store(false);
        client->peerSecureReady.store(false);
        client->MarkInactive();
        boost::system::error_code ignored;
        client->socket->next_layer().socket().cancel(ignored);
        client->socket->next_layer().socket().close(ignored);
    }
}

void RelayWebSocketServer::RemoveClient(const std::string& hostId, const std::shared_ptr<Peer>& peer)
{
    std::shared_ptr<Peer> host;
    bool removed = false;
    {
        std::lock_guard<std::mutex> lock(hostsMutex_);
        const auto found = hosts_.find(hostId);
        if (found == hosts_.end())
        {
            return;
        }
        auto& clients = found->second.clients;
        clients.erase(std::remove_if(clients.begin(), clients.end(), [&](const auto& client) {
                          if (client.lock() == peer)
                          {
                              host = found->second.peer.lock();
                              removed = true;
                              return true;
                          }
                          return client.expired();
                      }),
                      clients.end());
    }
    if (removed && audit_)
    {
        audit_(peer->userId, "viewer_signal_disconnected",
               peer->deviceName + " " + hostId + " " + peer->sessionId);
        if (peer->readyLogged.exchange(false))
        {
            audit_(peer->userId, "p2p_disconnected",
                   peer->deviceName + " " + hostId + " " + peer->sessionId);
        }
    }
    if (host)
    {
        SendJson(host, {{"type", "signal"},
                        {"message", {{"type", "direct-close"}, {"sessionId", peer->sessionId}}}});
    }
}

void RelayWebSocketServer::DisconnectUser(std::int64_t userId)
{
    std::vector<std::shared_ptr<Peer>> disconnected;
    {
        std::lock_guard<std::mutex> lock(peersMutex_);
        for (const auto& weakPeer : peers_)
        {
            if (const auto peer = weakPeer.lock(); peer && peer->userId == userId)
            {
                disconnected.push_back(peer);
            }
        }
    }
    for (const auto& peer : disconnected)
    {
        peer->MarkInactive();
        boost::system::error_code ignored;
        peer->socket->next_layer().socket().shutdown(Tcp::socket::shutdown_both, ignored);
        peer->socket->next_layer().socket().close(ignored);
    }
}

std::vector<RelayWebSocketServer::ConnectionSnapshot>
RelayWebSocketServer::GetConnectionSnapshots() const
{
    std::lock_guard<std::mutex> lock(hostsMutex_);
    std::vector<ConnectionSnapshot> connections;
    for (const auto& [hostId, host] : hosts_)
    {
        const auto hostPeer = host.peer.lock();
        if (hostPeer && hostPeer->active.load())
        {
            connections.push_back({hostPeer->userId, 0, hostPeer->deviceName, {}, "host", hostId,
                                   {}, hostPeer->connectedAt, false, false});
        }
        for (const auto& weakClient : host.clients)
        {
            const auto client = weakClient.lock();
            if (!client || !client->active.load())
            {
                continue;
            }
            connections.push_back(
                {client->userId,
                 host.userId,
                 client->deviceName,
                 hostPeer ? hostPeer->deviceName : std::string(),
                 "viewer",
                 hostId,
                 client->sessionId,
                 client->connectedAt,
                 client->secureReady.load(),
                 client->peerSecureReady.load()});
        }
    }
    return connections;
}
