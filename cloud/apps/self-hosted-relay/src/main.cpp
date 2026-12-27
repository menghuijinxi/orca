#include <cstdlib>
#include <csignal>
#include <chrono>
#include <ctime>
#include <atomic>
#include <algorithm>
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

#include "admin-page.h"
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
    response.set_header("Cache-Control", "no-store");
    response.set_content(body.dump(), "application/json; charset=utf-8");
}

Json HostJson(const RelayWebSocketServer::OnlineHost& host)
{
    return {{"hostId", host.hostId}, {"deviceName", host.deviceName}, {"publicKeyB64", host.publicKeyB64}};
}

std::string GuestProof(const Json& body)
{
    const auto proof = body.at("proof").get<std::string>();
    if (proof.size() != 64 || proof.find_first_not_of("0123456789abcdef") != std::string::npos)
    {
        throw std::runtime_error("配对凭据格式错误");
    }
    return proof;
}

auth::UserRecord AuthenticateBody(const Json& body, auth::AuthService& authentication,
                                  SqliteAuthStorage& storage)
{
    auth::SessionProof proof;
    proof.SetLoginCode(body.at("loginCode").get<std::string>());
    proof.SetDeviceName(body.at("deviceName").get<std::string>());
    const auto user = authentication.Authenticate(proof);
    if (storage.IsUserDisabled(user.GetId()))
    {
        storage.ExpireLogin(proof.GetLoginCode(), proof.GetDeviceName());
        throw std::runtime_error("账号已停用");
    }
    return user;
}

class AdminAuthenticationError final : public std::runtime_error
{
public:
    using std::runtime_error::runtime_error;
};

auth::SessionProof AdminProof(const httplib::Request& request)
{
    const auto authorization = request.get_header_value("Authorization");
    const auto deviceName = request.get_header_value("X-Orca-Device");
    if (authorization.rfind("Bearer ", 0) != 0 || authorization.size() <= 7 ||
        deviceName.empty())
    {
        throw AdminAuthenticationError("后台登录状态已失效，请重新登录");
    }
    auth::SessionProof proof;
    proof.SetLoginCode(authorization.substr(7));
    proof.SetDeviceName(deviceName);
    return proof;
}

auth::UserRecord AuthenticateAdmin(const httplib::Request& request,
                                   auth::AuthService& authentication,
                                   SqliteAuthStorage& storage)
{
    try
    {
        const auto sessionUser = authentication.Authenticate(AdminProof(request));
        const auto user = storage.GetUser(sessionUser.GetId());
        if (!user || storage.IsUserDisabled(sessionUser.GetId()) ||
            !auth::HasPermission(user->GetAuth(), auth::Permission::Admin))
        {
            throw AdminAuthenticationError("当前账号没有后台管理权限");
        }
        auto authenticatedUser = *user;
        authenticatedUser.SetStoredPassword("");
        return authenticatedUser;
    }
    catch (const AdminAuthenticationError&)
    {
        throw;
    }
    catch (const std::exception&)
    {
        throw AdminAuthenticationError("后台登录状态已失效，请重新登录");
    }
}

std::int64_t UserIdFromMatch(const httplib::Request& request)
{
    const auto id = std::stoll(request.matches[1].str());
    if (id <= 0)
    {
        throw std::runtime_error("用户 ID 无效");
    }
    return id;
}

void RegisterRoutes(
    httplib::Server& server, const std::string& clientPasswordSalt, const std::string& publicUrl,
    const std::string& websocketUrl, auth::AuthService& authentication,
    const auth::CredentialSecurity& credentialSecurity,
    SqliteAuthStorage& storage,
    RelayWebSocketServer& websocketServer)
{
    server.Get("/admin", [](const httplib::Request&, httplib::Response& response) {
        response.set_content(ORCA_ADMIN_PAGE, "text/html; charset=utf-8");
        response.set_header("Cache-Control", "no-store");
        response.set_header("X-Content-Type-Options", "nosniff");
        response.set_header("X-Frame-Options", "DENY");
        response.set_header("Content-Security-Policy",
                            "default-src 'none'; script-src 'unsafe-inline'; "
                            "style-src 'unsafe-inline'; connect-src 'self'; "
                            "base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    });
    server.Get("/admin/", [](const httplib::Request&, httplib::Response& response) {
        response.set_content(ORCA_ADMIN_PAGE, "text/html; charset=utf-8");
        response.set_header("Cache-Control", "no-store");
        response.set_header("X-Content-Type-Options", "nosniff");
        response.set_header("X-Frame-Options", "DENY");
        response.set_header("Content-Security-Policy",
                            "default-src 'none'; script-src 'unsafe-inline'; "
                            "style-src 'unsafe-inline'; connect-src 'self'; "
                            "base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    });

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

    const auto registerUser = [&authentication, &storage](const httplib::Request& request,
                                                          httplib::Response& response,
                                                          std::int64_t actorUserId) {
        try
        {
            const auto body = Json::parse(request.body);
            auth::Registration registration;
            registration.SetUsername(body.at("username").get<std::string>());
            registration.SetEmail(body.at("email").get<std::string>());
            registration.SetPhone(body.at("phone").get<std::string>());
            registration.SetClientPasswordHash(body.at("passwordHash").get<std::string>());
            const auto user = authentication.RegisterUser(registration);
            storage.AppendAuditLog(actorUserId, "user_registered", user.GetId(), "account created");
            SetJson(response, 201, {{"ok", true}, {"user", UserJson(user)}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
        }
    };
    server.Post("/v1/auth/register", [registerUser](const httplib::Request& request,
                                                   httplib::Response& response) {
        registerUser(request, response, 0);
    });
    server.Post("/v1/admin/users", [registerUser, &authentication, &storage](
                                       const httplib::Request& request, httplib::Response& response) {
        try
        {
            const auto admin = AuthenticateAdmin(request, authentication, storage);
            registerUser(request, response, admin.GetId());
        }
        catch (const AdminAuthenticationError& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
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
            if (storage.IsUserDisabled(saved.GetUser().GetId()))
            {
                storage.ExpireLogins(saved.GetUser().GetId(), std::nullopt);
                SetJson(response, 403, {{"ok", false}, {"error", "账号已停用"}});
                return;
            }
            storage.AppendAuditLog(saved.GetUser().GetId(), "client_login", saved.GetUser().GetId(),
                                   deviceName + " " + requestedClientKind);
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

    server.Post("/v1/auth/session", [&authentication, &storage](const httplib::Request& request,
                                                      httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            auth::SessionProof proof;
            proof.SetLoginCode(body.at("loginCode").get<std::string>());
            proof.SetDeviceName(body.at("deviceName").get<std::string>());
            const auto user = authentication.Authenticate(proof);
            if (storage.IsUserDisabled(user.GetId()))
            {
                storage.ExpireLogin(proof.GetLoginCode(), proof.GetDeviceName());
                SetJson(response, 403, {{"ok", false}, {"error", "账号已停用"}});
                return;
            }
            SetJson(response, 200, {{"ok", true}, {"user", UserJson(user)}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/admin/login", [&authentication, &storage](const httplib::Request& request,
                                                               httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto deviceName = body.at("deviceName").get<std::string>();
            if (deviceName.empty() || deviceName.size() > 128)
            {
                throw std::runtime_error("后台设备标识无效");
            }
            auth::LoginRequest login;
            login.SetLoginName(body.at("loginName").get<std::string>());
            login.SetClientPasswordHash(body.at("passwordHash").get<std::string>());
            login.SetDeviceName(deviceName);
            login.SetClientKind("backend");
            login.SetRemember(false);
            login.SetLoginDistrict(request.remote_addr);
            const auto saved = authentication.Login(login);
            const auto user = saved.GetUser();
            if (storage.IsUserDisabled(user.GetId()) ||
                !auth::HasPermission(user.GetAuth(), auth::Permission::Admin))
            {
                storage.ExpireLogin(saved.GetLoginCode(), deviceName);
                SetJson(response, 403, {{"ok", false}, {"error", "账号没有后台管理权限"}});
                return;
            }
            storage.AppendAuditLog(user.GetId(), "admin_login", user.GetId(), deviceName);
            SetJson(response, 200,
                    {{"ok", true}, {"loginCode", saved.GetLoginCode()},
                     {"deviceName", deviceName}, {"expiresAt", saved.GetExpiredTime()},
                     {"user", UserJson(user)}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Post("/v1/admin/logout", [&authentication, &storage](const httplib::Request& request,
                                                                 httplib::Response& response) {
        try
        {
            const auto admin = AuthenticateAdmin(request, authentication, storage);
            const auto proof = AdminProof(request);
            storage.AppendAuditLog(admin.GetId(), "admin_logout", admin.GetId(), "");
            storage.ExpireLogin(proof.GetLoginCode(), proof.GetDeviceName());
            SetJson(response, 200, {{"ok", true}});
        }
        catch (const AdminAuthenticationError& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Get("/v1/admin/users", [&authentication, &storage, &websocketServer](
                                      const httplib::Request& request, httplib::Response& response) {
        try
        {
            AuthenticateAdmin(request, authentication, storage);
            const auto active = websocketServer.GetConnectionSnapshots();
            Json users = Json::array();
            for (const auto& user : storage.GetUsers())
            {
                Json clients = Json::array();
                for (const auto& login : storage.GetLoginSummaries(user.GetId()))
                {
                    const auto kindSeparator = login.clientKind.find(':');
                    const auto clientKind = login.clientKind.substr(0, kindSeparator);
                    const auto matchesClient = [&](const auto& item) {
                        return item.userId == user.GetId() &&
                               item.deviceName == login.deviceName;
                    };
                    const auto hostOnline = std::any_of(
                        active.begin(), active.end(), [&](const auto& item) {
                            return matchesClient(item) && item.role == "host";
                        });
                    const auto viewerOnline = std::any_of(
                        active.begin(), active.end(), [&](const auto& item) {
                            return matchesClient(item) && item.role == "viewer";
                        });
                    const auto directReady = std::any_of(
                        active.begin(), active.end(), [&](const auto& item) {
                            return matchesClient(item) && item.role == "viewer" &&
                                   item.secureReady && item.peerSecureReady;
                        });
                    const auto online = hostOnline || viewerOnline;
                    const auto connectionState =
                        directReady
                            ? "P2P 加密直连已建立"
                            : (hostOnline
                                   ? "主机信令在线"
                                   : (viewerOnline ? "信令在线，P2P 连接协商中" : "未连接"));
                    clients.push_back({{"deviceName", login.deviceName},
                                       {"clientKind", clientKind},
                                       {"loginTime", login.loginTime},
                                       {"lastLoginTime", login.lastLoginTime},
                                       {"expiresAt", login.expiresAt},
                                       {"remoteAddress", login.remoteAddress},
                                       {"online", online},
                                       {"connectionState", connectionState}});
                }
                users.push_back({{"id", user.GetId()},
                                 {"username", user.GetUsername()},
                                 {"email", user.GetEmail()},
                                 {"phone", user.GetPhone()},
                                 {"registerTime", user.GetRegisterTime()},
                                 {"permissions", static_cast<std::int32_t>(user.GetAuth())},
                                 {"disabled", storage.IsUserDisabled(user.GetId())},
                                 {"clients", std::move(clients)}});
            }
            SetJson(response, 200, {{"ok", true}, {"users", std::move(users)}});
        }
        catch (const AdminAuthenticationError& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Get("/v1/admin/connections", [&authentication, &storage, &websocketServer](
                                             const httplib::Request& request,
                                             httplib::Response& response) {
        try
        {
            AuthenticateAdmin(request, authentication, storage);
            Json connections = Json::array();
            for (const auto& connection : websocketServer.GetConnectionSnapshots())
            {
                const auto ready =
                    connection.role == "viewer" && connection.secureReady &&
                    connection.peerSecureReady;
                connections.push_back(
                    {{"userId", connection.userId},
                     {"peerUserId", connection.peerUserId},
                     {"deviceName", connection.deviceName},
                     {"peerDeviceName", connection.peerDeviceName},
                     {"role", connection.role},
                     {"hostId", connection.hostId},
                     {"sessionId", connection.sessionId},
                     {"connectedAt", connection.connectedAt},
                     {"secureReady", connection.secureReady},
                     {"peerSecureReady", connection.peerSecureReady},
                     {"state", connection.role == "host"
                                   ? "主机信令在线"
                                   : (ready ? "P2P 加密直连已建立"
                                            : "信令在线，P2P 连接协商中")}});
            }
            SetJson(response, 200, {{"ok", true}, {"connections", std::move(connections)}});
        }
        catch (const AdminAuthenticationError& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Get("/v1/admin/logs", [&authentication, &storage](const httplib::Request& request,
                                                              httplib::Response& response) {
        try
        {
            AuthenticateAdmin(request, authentication, storage);
            auto limit = static_cast<std::size_t>(200);
            if (request.has_param("limit"))
            {
                limit = static_cast<std::size_t>(std::stoul(request.get_param_value("limit")));
            }
            Json logs = Json::array();
            for (const auto& entry : storage.GetAuditLogs(limit))
            {
                logs.push_back({{"id", entry.id},
                                {"createdAt", entry.createdAt},
                                {"actorUserId", entry.actorUserId},
                                {"action", entry.action},
                                {"targetUserId", entry.targetUserId},
                                {"details", entry.details}});
            }
            SetJson(response, 200, {{"ok", true}, {"logs", std::move(logs)}});
        }
        catch (const AdminAuthenticationError& error)
        {
            SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
        }
    });

    server.Patch(R"(/v1/admin/users/([0-9]+))",
                 [&authentication, &storage](const httplib::Request& request,
                                             httplib::Response& response) {
                     try
                     {
                         const auto admin = AuthenticateAdmin(request, authentication, storage);
                         const auto userId = UserIdFromMatch(request);
                         const auto body = Json::parse(request.body);
                         const auto existing = storage.GetUser(userId);
                         if (!existing)
                         {
                             SetJson(response, 404, {{"ok", false}, {"error", "用户不存在"}});
                             return;
                         }
                         auto updated = *existing;
                         updated.SetUsername(body.value("username", updated.GetUsername()));
                         updated.SetEmail(body.value("email", updated.GetEmail()));
                         updated.SetPhone(body.value("phone", updated.GetPhone()));
                         if (updated.GetUsername().empty() || updated.GetEmail().empty() ||
                             updated.GetPhone().empty())
                         {
                             throw std::runtime_error("用户名、邮箱和手机号均不能为空");
                         }
                         storage.UpdateUser(updated);
                         storage.AppendAuditLog(admin.GetId(), "user_profile_updated", userId,
                                                "profile fields updated");
                         SetJson(response, 200, {{"ok", true}, {"user", UserJson(updated)}});
                     }
                     catch (const AdminAuthenticationError& error)
                     {
                         SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
                     }
                     catch (const std::exception& error)
                     {
                         SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
                     }
                 });

    server.Patch(R"(/v1/admin/users/([0-9]+)/disabled)",
                 [&authentication, &storage, &websocketServer](
                     const httplib::Request& request, httplib::Response& response) {
                     try
                     {
                         const auto admin = AuthenticateAdmin(request, authentication, storage);
                         const auto userId = UserIdFromMatch(request);
                         const auto body = Json::parse(request.body);
                         const auto disabled = body.at("disabled").get<bool>();
                         const auto target = storage.GetUser(userId);
                         if (!target)
                         {
                             SetJson(response, 404, {{"ok", false}, {"error", "用户不存在"}});
                             return;
                         }
                         if (!storage.SetUserDisabled(userId, disabled))
                         {
                             throw std::runtime_error("不能停用最后一个有效管理员");
                         }
                         if (disabled)
                         {
                             storage.ExpireLogins(userId, std::nullopt);
                             websocketServer.DisconnectUser(userId);
                         }
                         storage.AppendAuditLog(admin.GetId(),
                                                disabled ? "user_disabled" : "user_enabled", userId,
                                                "");
                         SetJson(response, 200, {{"ok", true}, {"disabled", disabled}});
                     }
                     catch (const AdminAuthenticationError& error)
                     {
                         SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
                     }
                     catch (const std::exception& error)
                     {
                         SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
                     }
                 });

    server.Post(R"(/v1/admin/users/([0-9]+)/password)",
                [&authentication, &storage, &websocketServer](
                    const httplib::Request& request, httplib::Response& response) {
                    try
                    {
                        const auto admin = AuthenticateAdmin(request, authentication, storage);
                        const auto userId = UserIdFromMatch(request);
                        const auto body = Json::parse(request.body);
                        const auto passwordHash = body.at("passwordHash").get<std::string>();
                        if (!auth::CredentialSecurity::IsClientPasswordHash(passwordHash))
                        {
                            throw std::runtime_error("新密码格式无效");
                        }
                        authentication.ModifyPassword(AdminProof(request), userId, passwordHash);
                        websocketServer.DisconnectUser(userId);
                        storage.AppendAuditLog(admin.GetId(), "user_password_reset", userId, "");
                        SetJson(response, 200, {{"ok", true}});
                    }
                    catch (const AdminAuthenticationError& error)
                    {
                        SetJson(response, 401, {{"ok", false}, {"error", error.what()}});
                    }
                    catch (const std::exception& error)
                    {
                        SetJson(response, 400, {{"ok", false}, {"error", error.what()}});
                    }
                });

    server.Post("/v1/relay/host/register", [&authentication, &storage](
                                                 const httplib::Request& request,
                                                 httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication, storage);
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

    server.Post("/v1/relay/devices", [&authentication, &storage, &websocketServer](
        const httplib::Request& request, httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication, storage);
            const auto hostId = body.value("hostId", std::string());
            Json hosts = Json::array();
            Json guests = Json::array();
            for (const auto& host : websocketServer.GetOnlineHosts(user.GetId()))
            {
                if (host.hostId != hostId)
                {
                    hosts.push_back(HostJson(host));
                }
            }
            for (const auto& guest : storage.ListGuests(user.GetId(), hostId))
            {
                guests.push_back({{"proof", guest.proof}, {"deviceName", guest.deviceName}});
            }
            SetJson(response, 200, {{"hosts", hosts}, {"guests", guests}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"error", error.what()}});
        }
    });

    server.Post("/v1/relay/guests/create", [&authentication, &storage, &websocketServer](
        const httplib::Request& request, httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication, storage);
            const auto hostId = body.at("hostId").get<std::string>();
            const auto hosts = websocketServer.GetOnlineHosts(user.GetId());
            if (std::none_of(hosts.begin(), hosts.end(), [&](const auto& host) {
                    return host.hostId == hostId && host.deviceName == body.at("deviceName");
                }) || !storage.CreateGuestInvite(user.GetId(), hostId, GuestProof(body)))
            {
                throw std::runtime_error("请先让本机登录并连接信令服务");
            }
            storage.AppendAuditLog(user.GetId(), "guest_invited", user.GetId(), hostId);
            SetJson(response, 200, {{"ok", true}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"error", error.what()}});
        }
    });

    server.Post("/v1/relay/guests/redeem", [&storage, &websocketServer, websocketUrl](
        const httplib::Request& request, httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto name = body.at("deviceName").get<std::string>();
            if (name.empty() || name.size() > 128 || name.find_first_of("\r\n") != std::string::npos ||
                name.find('\0') != std::string::npos)
            {
                throw std::runtime_error("无效的设备名");
            }
            const auto hosts = websocketServer.GetOnlineHosts(0);
            const auto token = auth::CredentialSecurity::RandomHex(32);
            Json host;
            storage.RunTransaction([&] {
                const auto guest = storage.RedeemGuestInvite(
                    GuestProof(body), name, auth::CredentialSecurity::Sha256HexUpper(token));
                if (!guest)
                {
                    throw std::runtime_error("配对码无效、已使用或已过期");
                }
                const auto found = std::find_if(hosts.begin(), hosts.end(), [&](const auto& entry) {
                    return entry.hostId == guest->hostId;
                });
                if (found == hosts.end())
                {
                    throw std::runtime_error("电脑已离线，请在电脑上线后重试");
                }
                host = HostJson(*found);
                storage.AppendAuditLog(0, "guest_paired", 0, name + " " + guest->hostId);
            });
            SetJson(response, 200, {{"host", host}, {"websocketUrl", websocketUrl}, {"pairingToken", token}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"error", error.what()}});
        }
    });

    server.Post("/v1/relay/guests/revoke", [&authentication, &storage, &websocketServer](
        const httplib::Request& request, httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication, storage);
            const auto hostId = body.at("hostId").get<std::string>();
            const auto proof = GuestProof(body);
            if (!storage.RevokeGuest(user.GetId(), hostId, proof))
            {
                throw std::runtime_error("未找到该设备授权");
            }
            websocketServer.RevokeViewer(hostId, 0, proof);
            storage.AppendAuditLog(user.GetId(), "guest_revoked", user.GetId(), hostId);
            SetJson(response, 200, {{"ok", true}});
        }
        catch (const std::exception& error)
        {
            SetJson(response, 400, {{"error", error.what()}});
        }
    });

    server.Post("/v1/relay/pairing/create", [&authentication, &storage](
                                                 const httplib::Request& request,
                                                 httplib::Response& response) {
        try
        {
            const auto body = Json::parse(request.body);
            const auto user = AuthenticateBody(body, authentication, storage);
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
            storage.AppendAuditLog(user.GetId(), "pairing_created", user.GetId(), hostId);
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
            const auto user = AuthenticateBody(body, authentication, storage);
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
            storage.AppendAuditLog(user.GetId(), "pairing_redeemed", user.GetId(), *hostId);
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
            const auto owner = AuthenticateBody(body, authentication, storage);
            const auto hostId = body.at("hostId").get<std::string>();
            const auto viewerUserId = body.at("viewerUserId").get<std::int64_t>();
            const auto revoked = storage.RevokeRelayHostViewer(owner.GetId(), viewerUserId, hostId);
            if (revoked)
            {
                websocketServer.RevokeViewer(hostId, viewerUserId);
                storage.AppendAuditLog(owner.GetId(), "pairing_revoked", viewerUserId, hostId);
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
            [&authentication, &storage](const std::string& loginCode, const std::string& deviceName) {
                auth::SessionProof proof;
                proof.SetLoginCode(loginCode);
                proof.SetDeviceName(deviceName);
                const auto user = authentication.Authenticate(proof);
                return storage.IsUserDisabled(user.GetId()) ? 0 : user.GetId();
            },
            [&storage](std::int64_t userId, const std::string& hostId, const std::string& deviceName) {
                return storage.RegisterRelayHost(userId, hostId, deviceName);
            },
            [&storage](std::int64_t userId, const std::string& hostId) {
                return storage.CanViewRelayHost(userId, hostId);
            },
            [&storage](const std::string& hostId, const std::string& token, const std::string& deviceName) {
                const auto guest = storage.FindGuest(hostId, auth::CredentialSecurity::Sha256HexUpper(token));
                return guest && guest->deviceName == deviceName ? guest->proof : std::string();
            },
            [&storage](std::int64_t userId, const std::string& action,
                       const std::string& details) {
                storage.AppendAuditLog(userId, action, userId, details);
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
