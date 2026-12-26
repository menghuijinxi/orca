#include <cstdlib>
#include <csignal>
#include <chrono>
#include <ctime>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <thread>

#include <httplib.h>
#include <nlohmann/json.hpp>

#include <AuthService.h>
#include <CredentialSecurity.h>

#include "relay-websocket-server.h"
#include "sqlite-auth-storage.h"

namespace
{
using Json = nlohmann::json;
volatile std::sig_atomic_t shutdownRequested = 0;

void HandleSignal(int)
{
    shutdownRequested = 1;
}

std::string ReadEnvironment(const char* name, std::string fallback)
{
    const auto* value = std::getenv(name);
    return value == nullptr || *value == '\0' ? std::move(fallback) : value;
}

std::filesystem::path ResolveDataDirectory()
{
    const auto configured = std::getenv("ORCA_RELAY_DATA_DIR");
    return configured == nullptr || *configured == '\0'
               ? std::filesystem::current_path() / "data"
               : std::filesystem::path(configured);
}

Json LoadOrCreateSecrets(const std::filesystem::path& path)
{
    if (std::filesystem::exists(path))
    {
        std::ifstream input(path, std::ios::binary);
        Json secrets;
        input >> secrets;
        if (!secrets.contains("clientPasswordSalt") ||
            !secrets.contains("serverPasswordPepper"))
        {
            throw std::runtime_error("Relay secrets file is incomplete");
        }
        return secrets;
    }

    Json secrets = {
        {"clientPasswordSalt", auth::CredentialSecurity::RandomHex(32)},
        {"serverPasswordPepper", auth::CredentialSecurity::RandomHex(32)}};
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
    if (!output)
    {
        throw std::runtime_error("Cannot create Relay secrets file");
    }
    output << secrets.dump(2) << '\n';
    output.close();
    if (!output)
    {
        throw std::runtime_error("Cannot persist Relay secrets file");
    }
    return secrets;
}

Json UserJson(const auth::UserRecord& user)
{
    return {{"id", user.GetId()},
            {"username", user.GetUsername()},
            {"email", user.GetEmail()},
            {"phone", user.GetPhone()},
            {"registerTime", user.GetRegisterTime()},
            {"permissions", static_cast<std::int32_t>(user.GetAuth())}};
}

void SetJson(httplib::Response& response, int status, const Json& body)
{
    response.status = status;
    response.set_content(body.dump(), "application/json; charset=utf-8");
}

auth::UserRecord AuthenticateBody(const Json& body, auth::AuthService& authentication)
{
    auth::SessionProof proof;
    proof.SetLoginCode(body.at("loginCode").get<std::string>());
    proof.SetDeviceName(body.at("deviceName").get<std::string>());
    return authentication.Authenticate(proof);
}

void RegisterRoutes(
    httplib::Server& server, const std::string& clientPasswordSalt, const std::string& publicUrl,
    const std::string& websocketUrl, auth::AuthService& authentication,
    const auth::CredentialSecurity& credentialSecurity,
    SqliteAuthStorage& storage,
    RelayWebSocketServer& websocketServer)
{
    const auto healthHandler = [](const httplib::Request&, httplib::Response& response) {
        SetJson(response, 200, {{"ok", true},
                                {"service", "orca-self-hosted-relay"},
                                {"transport", "direct-only"},
                                {"serverDataRelay", false}});
    };
    server.Get("/", healthHandler);
    server.Get("/health", healthHandler);

    server.Get("/v1/config", [clientPasswordSalt, publicUrl, websocketUrl](
                                 const httplib::Request&, httplib::Response& response) {
        SetJson(response, 200,
                {{"v", 1},
                 {"clientPasswordSalt", clientPasswordSalt},
                 {"publicUrl", publicUrl},
                 {"websocketUrl", websocketUrl}});
    });

    server.Post("/v1/auth/register", [&authentication](const httplib::Request& request,
                                                       httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            auth::Registration registration;
            registration.SetUsername(body.at("username").get<std::string>());
            registration.SetEmail(body.at("email").get<std::string>());
            registration.SetPhone(body.at("phone").get<std::string>());
            registration.SetClientPasswordHash(body.at("passwordHash").get<std::string>());
            const auto user = authentication.RegisterUser(registration);
            SetJson(response, 201, {{"ok", true}, {"user", UserJson(user)}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/auth/login", [&authentication, &credentialSecurity, &storage](
                                       const httplib::Request& request,
                                       httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto requestedClientKind = body.at("clientKind").get<std::string>();
            const auto deviceName = body.at("deviceName").get<std::string>();
            if ((requestedClientKind != "desktop" && requestedClientKind != "mobile") ||
                deviceName.empty())
            {
                throw std::runtime_error("客户端类型或设备标识无效");
            }
            const auto deviceSuffix =
                auth::CredentialSecurity::Sha256HexUpper(deviceName).substr(0, 24);
            const auto scopedClientKind = requestedClientKind + ":" + deviceSuffix;
            auth::AuthService deviceAuthentication(storage, credentialSecurity, {scopedClientKind});
            auth::LoginRequest login;
            login.SetLoginName(body.at("loginName").get<std::string>());
            login.SetClientPasswordHash(body.at("passwordHash").get<std::string>());
            login.SetDeviceName(deviceName);
            login.SetClientKind(scopedClientKind);
            login.SetRemember(body.value("remember", true));
            login.SetLoginDistrict(request.remote_addr);
            const auto saved = deviceAuthentication.Login(login);
            SetJson(response, 200,
                    {{"ok", true},
                     {"loginCode", saved.GetLoginCode()},
                     {"deviceName", saved.GetDeviceName()},
                     {"expiresAt", saved.GetExpiredTime()},
                     {"user", UserJson(saved.GetUser())}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/auth/session", [&authentication](const httplib::Request& request,
                                                      httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            auth::SessionProof proof;
            proof.SetLoginCode(body.at("loginCode").get<std::string>());
            proof.SetDeviceName(body.at("deviceName").get<std::string>());
            const auto user = authentication.Authenticate(proof);
            SetJson(response, 200, {{"ok", true}, {"user", UserJson(user)}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/relay/host/register", [&authentication, &storage](
                                                 const httplib::Request& request,
                                                 httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication);
            const auto hostId = body.at("hostId").get<std::string>();
            const auto deviceName = body.at("deviceName").get<std::string>();
            if (hostId.empty() || hostId.size() > 128 || deviceName.empty())
            {
                throw std::runtime_error("主机标识或设备名无效");
            }
            const auto registered = storage.RegisterRelayHost(user.GetId(), hostId, deviceName);
            SetJson(response, registered ? 200 : 403,
                    {{"ok", registered}, {"hostId", registered ? hostId : std::string()},
                     {"error", registered ? std::string() : "该主机标识已由其他用户注册"}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/relay/pairing/create", [&authentication, &storage](
                                                 const httplib::Request& request,
                                                 httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication);
            const auto hostId = body.at("hostId").get<std::string>();
            const auto now = static_cast<std::int64_t>(std::time(nullptr));
            const auto expiresAt = now + 300;
            const auto code = auth::CredentialSecurity::RandomHex(16);
            bool created = false;
            storage.RunTransaction([&] {
                created = storage.CreateRelayPairingCode(user.GetId(), hostId, code, expiresAt);
            });
            if (!created)
            {
                SetJson(response, 403, {{"ok", false}, {"error", "当前账号不拥有该主机"}});
                return;
            }
            SetJson(response, 200, {{"ok", true}, {"hostId", hostId}, {"pairingCode", code},
                                   {"expiresAt", expiresAt}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/relay/pairing/redeem", [&authentication, &storage](
                                                 const httplib::Request& request,
                                                 httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication);
            std::optional<std::string> hostId;
            storage.RunTransaction([&] {
                hostId = storage.RedeemRelayPairingCode(
                    user.GetId(), body.at("pairingCode").get<std::string>(),
                    static_cast<std::int64_t>(std::time(nullptr)));
            });
            if (!hostId)
            {
                SetJson(response, 400, {{"ok", false}, {"error", "配对码无效、已使用或已过期"}});
                return;
            }
            SetJson(response, 200, {{"ok", true}, {"hostId", *hostId}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/relay/pairing/revoke", [&authentication, &storage, &websocketServer](
                                                 const httplib::Request& request,
                                                 httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto owner = AuthenticateBody(body, authentication);
            const auto hostId = body.at("hostId").get<std::string>();
            const auto viewerUserId = body.at("viewerUserId").get<std::int64_t>();
            const auto revoked = storage.RevokeRelayHostViewer(owner.GetId(), viewerUserId, hostId);
            if (revoked)
            {
                websocketServer.RevokeViewer(hostId, viewerUserId);
            }
            SetJson(response, revoked ? 200 : 404,
                    {{"ok", revoked}, {"error", revoked ? std::string() : "未找到该配对关系"}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
        }
    });
}
}

int main()
{
    try
    {
        const auto dataDirectory = ResolveDataDirectory();
        std::filesystem::create_directories(dataDirectory);
        const auto secrets = LoadOrCreateSecrets(dataDirectory / "relay-secrets.json");
        SqliteAuthStorage storage((dataDirectory / "relay.sqlite3").string());
        auth::CredentialSecurity credentialSecurity(
            secrets.at("serverPasswordPepper").get<std::string>());
        auth::AuthService authentication(storage, credentialSecurity,
                                         {"desktop", "mobile", "backend"});

        httplib::Server server;
        server.set_payload_max_length(16 * 1024);
        const auto publicUrl =
            ReadEnvironment("ORCA_RELAY_PUBLIC_URL", "http://127.0.0.1:8080");
        const auto websocketUrl =
            ReadEnvironment("ORCA_RELAY_WEBSOCKET_URL", "ws://127.0.0.1:8081");

        const auto address = ReadEnvironment("ORCA_RELAY_BIND", "127.0.0.1");
        const auto port = std::stoi(ReadEnvironment("ORCA_RELAY_HTTP_PORT", "8080"));
        const auto websocketPort =
            static_cast<unsigned short>(std::stoi(ReadEnvironment("ORCA_RELAY_WS_PORT", "8081")));
        const auto websocketAddress = ReadEnvironment("ORCA_RELAY_WS_BIND", address);
        RelayWebSocketServer websocketServer(
            websocketAddress, websocketPort,
            [&authentication](const std::string& loginCode, const std::string& deviceName) {
                auth::SessionProof proof;
                proof.SetLoginCode(loginCode);
                proof.SetDeviceName(deviceName);
                return authentication.Authenticate(proof).GetId();
            },
            [&storage](std::int64_t userId, const std::string& hostId) {
                return storage.RegisterRelayHost(userId, hostId, "desktop");
            },
            [&storage](std::int64_t userId, const std::string& hostId) {
                return storage.CanViewRelayHost(userId, hostId);
            });
        RegisterRoutes(server, secrets.at("clientPasswordSalt").get<std::string>(), publicUrl,
                       websocketUrl,
                       authentication, credentialSecurity, storage, websocketServer);
        websocketServer.Start();
        std::cout << "Orca self-hosted Relay API listening on " << address << ':' << port << std::endl;
        std::cout << "Orca self-hosted Relay WebSocket listening on " << websocketAddress << ':'
                  << websocketPort << std::endl;
        std::cout << "Data directory: " << dataDirectory.string() << std::endl;

        std::signal(SIGINT, HandleSignal);
        std::signal(SIGTERM, HandleSignal);
        std::atomic<bool> httpFailed = false;
        std::thread httpThread([&server, &address, port, &httpFailed] {
            if (!server.listen(address, port))
            {
                httpFailed.store(true);
            }
        });
        while (!shutdownRequested && !httpFailed.load())
        {
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
        server.stop();
        websocketServer.Stop();
        httpThread.join();
        if (httpFailed.load())
        {
            throw std::runtime_error("Cannot bind Relay HTTP listener");
        }
    }
    catch (const std::exception& error)
    {
        std::cerr << "Relay server failed: " << error.what() << std::endl;
        return 1;
    }
    return 0;
}
