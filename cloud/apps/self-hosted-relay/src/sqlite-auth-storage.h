#pragma once

#include <cstdint>
#include <cstddef>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include <sqlite3.h>

#include <AuthStorage.h>

struct RelayLoginSummary
{
    std::string deviceName;
    std::string clientKind;
    std::int64_t loginTime = 0;
    std::int64_t lastLoginTime = 0;
    std::int64_t expiresAt = 0;
    std::string remoteAddress;
};

struct RelayAuditLog
{
    std::int64_t id = 0;
    std::int64_t createdAt = 0;
    std::int64_t actorUserId = 0;
    std::string action;
    std::int64_t targetUserId = 0;
    std::string details;
};

struct RelayGuest
{
    std::string proof;
    std::string hostId;
    std::string deviceName;
    std::int64_t expiresAt;
};

class SqliteAuthStorage final : public auth::AuthStorage
{
public:
    explicit SqliteAuthStorage(const std::string& databasePath);
    ~SqliteAuthStorage() override;

    void RunTransaction(const std::function<void()>& operation) override;
    std::vector<auth::UserRecord> FindUsers(const std::string& identifier) override;
    std::optional<auth::UserRecord> GetUser(std::int64_t userId) override;
    std::vector<auth::UserRecord> GetUsers() override;
    std::int64_t InsertUser(const auth::UserRecord& user) override;
    void UpdateUser(const auth::UserRecord& user) override;
    std::optional<auth::LoginRecord> FindLogin(const auth::SessionProof& proof) override;
    void InsertLogin(const auth::LoginRecord& login) override;
    void UpdateLogin(const auth::LoginRecord& login) override;
    void ExpireLogins(
        std::int64_t userId, const std::optional<std::string>& clientKind) override;
    void UpdateCachedAuth(std::int64_t userId, auth::Permission permission) override;
    std::vector<std::int64_t> GetUserTypes(std::int64_t userId) override;
    std::vector<auth::ResourceType> FindTypes(const std::vector<std::string>& names) override;
    void AddUserType(std::int64_t userId, std::int64_t typeId) override;
    void RemoveUserType(std::int64_t userId, std::int64_t typeId) override;
    bool RegisterRelayHost(std::int64_t userId, const std::string& hostId,
                           const std::string& deviceName);
    bool CreateRelayPairingCode(std::int64_t userId, const std::string& hostId,
                                const std::string& code, std::int64_t expiresAt);
    std::optional<std::string> RedeemRelayPairingCode(std::int64_t userId,
                                                       const std::string& code,
                                                       std::int64_t now);
    bool CanViewRelayHost(std::int64_t userId, const std::string& hostId);
    bool CreateGuestInvite(std::int64_t owner, const std::string& hostId, const std::string& proof);
    std::optional<RelayGuest> RedeemGuestInvite(const std::string& proof, const std::string& name,
                                               const std::string& tokenHash);
    std::optional<RelayGuest> FindGuest(const std::string& hostId, const std::string& tokenHash);
    std::vector<RelayGuest> ListGuests(std::int64_t owner, const std::string& hostId);
    bool RevokeGuest(std::int64_t owner, const std::string& hostId, const std::string& proof);
    bool RevokeRelayHostViewer(std::int64_t ownerUserId, std::int64_t viewerUserId,
                               const std::string& hostId);
    bool IsUserDisabled(std::int64_t userId);
    bool SetUserDisabled(std::int64_t userId, bool disabled);
    void ExpireLogin(const std::string& loginCode, const std::string& deviceName);
    std::vector<RelayLoginSummary> GetLoginSummaries(std::int64_t userId);
    void AppendAuditLog(std::int64_t actorUserId, const std::string& action,
                        std::int64_t targetUserId, const std::string& details);
    std::vector<RelayAuditLog> GetAuditLogs(std::size_t limit);

private:
    sqlite3* database_ = nullptr;
    std::recursive_mutex mutex_;
};
