#pragma once

#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include <sqlite3.h>

#include <AuthStorage.h>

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
    bool RevokeRelayHostViewer(std::int64_t ownerUserId, std::int64_t viewerUserId,
                               const std::string& hostId);

private:
    sqlite3* database_ = nullptr;
    std::recursive_mutex mutex_;
};
