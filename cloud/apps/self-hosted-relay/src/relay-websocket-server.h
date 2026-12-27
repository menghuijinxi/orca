#pragma once

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include <boost/asio.hpp>
#include <boost/beast/core/tcp_stream.hpp>
#include <boost/beast/websocket.hpp>

class RelayWebSocketServer
{
public:
    using Authenticate = std::function<std::int64_t(const std::string&, const std::string&)>;
    using RegisterHostOwner = std::function<bool(std::int64_t, const std::string&, const std::string&)>;
    using AuthorizeClient = std::function<bool(std::int64_t, const std::string&)>;
    using AuthorizeGuest = std::function<std::string(const std::string&, const std::string&, const std::string&)>;
    using Audit = std::function<void(std::int64_t, const std::string&, const std::string&)>;

    struct ConnectionSnapshot
    {
        std::int64_t userId = 0;
        std::int64_t peerUserId = 0;
        std::string deviceName;
        std::string peerDeviceName;
        std::string role;
        std::string hostId;
        std::string sessionId;
        std::int64_t connectedAt = 0;
        bool secureReady = false;
        bool peerSecureReady = false;
    };

    struct OnlineHost
    {
        std::string hostId;
        std::string deviceName;
        std::string publicKeyB64;
    };

    RelayWebSocketServer(std::string bindAddress, unsigned short port, Authenticate authenticate,
                         RegisterHostOwner registerHost, AuthorizeClient authorizeClient,
                         AuthorizeGuest authorizeGuest, Audit audit = {});
    ~RelayWebSocketServer();

    void Start();
    void Stop();
    void RevokeViewer(const std::string& hostId, std::int64_t viewerUserId,
                      const std::string& guestProof = {});
    std::vector<OnlineHost> GetOnlineHosts(std::int64_t owner) const;
    void DisconnectUser(std::int64_t userId);
    std::vector<ConnectionSnapshot> GetConnectionSnapshots() const;

private:
    struct Worker
    {
        std::thread thread;
        std::shared_ptr<std::atomic<bool>> done;
    };

    struct Peer
    {
        struct NegotiationBudget
        {
            bool descriptionSent = false;
            std::size_t messages = 0;
            std::size_t bytes = 0;
            bool Allow(const std::string& type, std::size_t size);
        };
        NegotiationBudget fromViewer;
        NegotiationBudget fromHost;
        std::int64_t userId = 0;
        std::string deviceName;
        std::string role;
        std::string hostId;
        std::string sessionId;
        std::string publicKeyB64;
        std::string grant;
        std::int64_t connectedAt = 0;
        std::atomic<bool> secureReady = false;
        std::atomic<bool> peerSecureReady = false;
        std::atomic<bool> readyLogged = false;
        std::shared_ptr<boost::beast::websocket::stream<boost::beast::tcp_stream>> socket;
        std::mutex writeMutex;
        std::atomic<bool> active = true;

        bool WriteSignal(const std::string& data);
        void MarkInactive();
    };

    struct Host
    {
        std::int64_t userId = 0;
        std::weak_ptr<Peer> peer;
        std::vector<std::weak_ptr<Peer>> clients;
    };

    void AcceptLoop();
    void HandleConnection(boost::asio::ip::tcp::socket socket);
    void HandleHostSignal(const std::string& hostId, const std::shared_ptr<Peer>& peer);
    void HandleClientSignal(const std::string& hostId, const std::shared_ptr<Peer>& peer);
    bool ReadAndValidateSignal(const std::shared_ptr<Peer>& peer, std::string& signal);
    void SendDirectOnlyError(const std::shared_ptr<Peer>& peer, const char* code);
    bool RegisterHost(const std::string& hostId, const std::shared_ptr<Peer>& peer);
    std::shared_ptr<Peer> FindHost(const std::string& hostId);
    std::shared_ptr<Peer> FindClient(const std::string& hostId, const std::string& sessionId);
    void RemoveHost(const std::string& hostId, const std::shared_ptr<Peer>& peer);
    void RemoveClient(const std::string& hostId, const std::shared_ptr<Peer>& peer);

    std::string bindAddress_;
    unsigned short port_;
    Authenticate authenticate_;
    RegisterHostOwner registerHost_;
    AuthorizeClient authorizeClient_;
    AuthorizeGuest authorizeGuest_;
    Audit audit_;
    boost::asio::io_context ioContext_;
    boost::asio::ip::tcp::acceptor acceptor_;
    std::atomic<bool> running_ = false;
    std::thread acceptThread_;
    std::mutex workerMutex_;
    std::vector<Worker> workers_;
    mutable std::mutex hostsMutex_;
    std::unordered_map<std::string, Host> hosts_;
    std::mutex peersMutex_;
    std::vector<std::weak_ptr<Peer>> peers_;
};
