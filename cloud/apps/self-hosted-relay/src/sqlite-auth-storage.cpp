#include "sqlite-auth-storage.h"

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace
{
class Statement
{
public:
    Statement(sqlite3* database, const char* sql) : database_(database)
    {
        if (sqlite3_prepare_v2(database_, sql, -1, &statement_, nullptr) != SQLITE_OK)
        {
            throw std::runtime_error(sqlite3_errmsg(database_));
        }
    }

    ~Statement()
    {
        sqlite3_finalize(statement_);
    }

    Statement(const Statement&) = delete;
    Statement& operator=(const Statement&) = delete;

    sqlite3_stmt* Get() const
    {
        return statement_;
    }

    void BindText(int index, const std::string& value)
    {
        if (sqlite3_bind_text(statement_, index, value.c_str(), -1, SQLITE_TRANSIENT) != SQLITE_OK)
        {
            throw std::runtime_error(sqlite3_errmsg(database_));
        }
    }

    void BindInt64(int index, std::int64_t value)
    {
        if (sqlite3_bind_int64(statement_, index, value) != SQLITE_OK)
        {
            throw std::runtime_error(sqlite3_errmsg(database_));
        }
    }

    bool StepRow()
    {
        const auto result = sqlite3_step(statement_);
        if (result == SQLITE_ROW)
        {
            return true;
        }
        if (result == SQLITE_DONE)
        {
            return false;
        }
        throw std::runtime_error(sqlite3_errmsg(database_));
    }

    void StepDone()
    {
        if (sqlite3_step(statement_) != SQLITE_DONE)
        {
            throw std::runtime_error(sqlite3_errmsg(database_));
        }
    }

private:
    sqlite3* database_;
    sqlite3_stmt* statement_ = nullptr;
};

std::string TextColumn(sqlite3_stmt* statement, int column)
{
    const auto* value = reinterpret_cast<const char*>(sqlite3_column_text(statement, column));
    return value == nullptr ? std::string() : std::string(value);
}

RelayLoginSummary ReadLoginSummary(sqlite3_stmt* statement)
{
    return {TextColumn(statement, 0), TextColumn(statement, 1),
            sqlite3_column_int64(statement, 2), sqlite3_column_int64(statement, 3),
            sqlite3_column_int64(statement, 4), TextColumn(statement, 5)};
}

RelayAuditLog ReadAuditLog(sqlite3_stmt* statement)
{
    return {sqlite3_column_int64(statement, 0), sqlite3_column_int64(statement, 1),
            sqlite3_column_int64(statement, 2), TextColumn(statement, 3),
            sqlite3_column_int64(statement, 4), TextColumn(statement, 5)};
}

auth::UserRecord ReadUser(sqlite3_stmt* statement, int offset = 0)
{
    auth::UserRecord user;
    user.SetId(sqlite3_column_int64(statement, offset));
    user.SetUsername(TextColumn(statement, offset + 1));
    user.SetStoredPassword(TextColumn(statement, offset + 2));
    user.SetEmail(TextColumn(statement, offset + 3));
    user.SetPhone(TextColumn(statement, offset + 4));
    user.SetRegisterTime(sqlite3_column_int64(statement, offset + 5));
    user.SetAuth(static_cast<auth::Permission>(sqlite3_column_int(statement, offset + 6)));
    return user;
}

constexpr const char* kUserColumns =
    "id, username, stored_password, email, phone, register_time, auth";

auth::LoginRecord ReadLogin(sqlite3_stmt* statement)
{
    auth::LoginRecord login;
    login.SetId(sqlite3_column_int64(statement, 0));
    login.SetLoginCode(TextColumn(statement, 1));
    login.SetDeviceName(TextColumn(statement, 2));
    login.SetClientKind(TextColumn(statement, 3));
    login.SetLoginTime(sqlite3_column_int64(statement, 4));
    login.SetLastLoginTime(sqlite3_column_int64(statement, 5));
    login.SetExpiredTime(sqlite3_column_int64(statement, 6));
    login.SetLoginDistrict(TextColumn(statement, 7));
    login.SetType(static_cast<auth::LoginType>(sqlite3_column_int(statement, 8)));
    login.SetUser(ReadUser(statement, 9));
    return login;
}
}

SqliteAuthStorage::SqliteAuthStorage(const std::string& databasePath)
{
    if (sqlite3_open_v2(
            databasePath.c_str(), &database_, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE |
                                                  SQLITE_OPEN_FULLMUTEX,
            nullptr) != SQLITE_OK)
    {
        const std::string error = database_ == nullptr ? "cannot open database" : sqlite3_errmsg(database_);
        if (database_ != nullptr)
        {
            sqlite3_close(database_);
            database_ = nullptr;
        }
        throw std::runtime_error(error);
    }
    sqlite3_busy_timeout(database_, 5000);
    const char* schema =
        "PRAGMA journal_mode=WAL;"
        "PRAGMA foreign_keys=ON;"
        "CREATE TABLE IF NOT EXISTS users ("
        "id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, "
        "stored_password TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT NOT NULL UNIQUE, "
        "register_time INTEGER NOT NULL, auth INTEGER NOT NULL DEFAULT 0);"
        "CREATE TABLE IF NOT EXISTS logins ("
        "id INTEGER PRIMARY KEY AUTOINCREMENT, login_code TEXT NOT NULL UNIQUE, "
        "device_name TEXT NOT NULL, client_kind TEXT NOT NULL, login_time INTEGER NOT NULL, "
        "last_login_time INTEGER NOT NULL, expired_time INTEGER NOT NULL, "
        "login_district TEXT NOT NULL, type INTEGER NOT NULL, user_id INTEGER NOT NULL "
        "REFERENCES users(id), cached_username TEXT NOT NULL, cached_password TEXT NOT NULL, "
        "cached_email TEXT NOT NULL, cached_phone TEXT NOT NULL, cached_register_time INTEGER NOT NULL, "
        "cached_auth INTEGER NOT NULL);"
        "CREATE INDEX IF NOT EXISTS idx_logins_proof ON logins(login_code, device_name);"
        "CREATE TABLE IF NOT EXISTS resource_types ("
        "id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL);"
        "CREATE TABLE IF NOT EXISTS user_types ("
        "user_id INTEGER NOT NULL REFERENCES users(id), type_id INTEGER NOT NULL "
        "REFERENCES resource_types(id), PRIMARY KEY(user_id, type_id));"
        "CREATE TABLE IF NOT EXISTS relay_hosts ("
        "host_id TEXT PRIMARY KEY, owner_user_id INTEGER NOT NULL REFERENCES users(id), "
        "device_name TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()));"
        "CREATE TABLE IF NOT EXISTS relay_pairing_codes ("
        "code TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES relay_hosts(host_id), "
        "owner_user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);"
        "CREATE TABLE IF NOT EXISTS relay_guests ("
        "proof TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES relay_hosts(host_id), "
        "device_name TEXT NOT NULL DEFAULT '', token_hash TEXT UNIQUE, expires_at INTEGER NOT NULL);"
        "CREATE INDEX IF NOT EXISTS idx_guest_host ON relay_guests(host_id);"
        "CREATE TABLE IF NOT EXISTS relay_host_viewers ("
        "host_id TEXT NOT NULL REFERENCES relay_hosts(host_id), viewer_user_id INTEGER NOT NULL "
        "REFERENCES users(id), paired_at INTEGER NOT NULL DEFAULT (unixepoch()), "
        "PRIMARY KEY(host_id, viewer_user_id));"
        "CREATE TABLE IF NOT EXISTS relay_user_status ("
        "user_id INTEGER PRIMARY KEY REFERENCES users(id), disabled INTEGER NOT NULL DEFAULT 0);"
        "CREATE TABLE IF NOT EXISTS relay_audit_logs ("
        "id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL DEFAULT (unixepoch()), "
        "actor_user_id INTEGER NOT NULL DEFAULT 0, action TEXT NOT NULL, "
        "target_user_id INTEGER NOT NULL DEFAULT 0, details TEXT NOT NULL DEFAULT '');"
        "CREATE INDEX IF NOT EXISTS idx_relay_audit_logs_created ON relay_audit_logs(created_at DESC);";
    char* error = nullptr;
    if (sqlite3_exec(database_, schema, nullptr, nullptr, &error) != SQLITE_OK)
    {
        const std::string message = error == nullptr ? sqlite3_errmsg(database_) : error;
        sqlite3_free(error);
        throw std::runtime_error(message);
    }
}

SqliteAuthStorage::~SqliteAuthStorage()
{
    if (database_ != nullptr)
    {
        sqlite3_close(database_);
    }
}

void SqliteAuthStorage::RunTransaction(const std::function<void()>& operation)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    char* error = nullptr;
    if (sqlite3_exec(database_, "BEGIN IMMEDIATE", nullptr, nullptr, &error) != SQLITE_OK)
    {
        const std::string message = error == nullptr ? sqlite3_errmsg(database_) : error;
        sqlite3_free(error);
        throw std::runtime_error(message);
    }
    try
    {
        operation();
        if (sqlite3_exec(database_, "COMMIT", nullptr, nullptr, nullptr) != SQLITE_OK)
        {
            throw std::runtime_error(sqlite3_errmsg(database_));
        }
    }
    catch (...)
    {
        sqlite3_exec(database_, "ROLLBACK", nullptr, nullptr, nullptr);
        throw;
    }
}

std::vector<auth::UserRecord> SqliteAuthStorage::FindUsers(const std::string& identifier)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, (std::string("SELECT ") + kUserColumns +
                                    " FROM users WHERE username=?1 OR email=?1 OR phone=?1")
                                       .c_str());
    statement.BindText(1, identifier);
    std::vector<auth::UserRecord> users;
    while (statement.StepRow())
    {
        users.push_back(ReadUser(statement.Get()));
    }
    return users;
}

std::optional<auth::UserRecord> SqliteAuthStorage::GetUser(std::int64_t userId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, (std::string("SELECT ") + kUserColumns + " FROM users WHERE id=?1")
                                       .c_str());
    statement.BindInt64(1, userId);
    return statement.StepRow() ? std::optional<auth::UserRecord>(ReadUser(statement.Get()))
                               : std::nullopt;
}

std::vector<auth::UserRecord> SqliteAuthStorage::GetUsers()
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, (std::string("SELECT ") + kUserColumns + " FROM users ORDER BY id")
                                       .c_str());
    std::vector<auth::UserRecord> users;
    while (statement.StepRow())
    {
        users.push_back(ReadUser(statement.Get()));
    }
    return users;
}

std::int64_t SqliteAuthStorage::InsertUser(const auth::UserRecord& user)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "INSERT INTO users(username, stored_password, email, phone, register_time, auth) "
                        "VALUES(?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT DO NOTHING");
    statement.BindText(1, user.GetUsername());
    statement.BindText(2, user.GetStoredPassword());
    statement.BindText(3, user.GetEmail());
    statement.BindText(4, user.GetPhone());
    statement.BindInt64(5, user.GetRegisterTime());
    statement.BindInt64(6, static_cast<std::int32_t>(user.GetAuth()));
    statement.StepDone();
    if (sqlite3_changes(database_) == 0)
    {
        throw std::runtime_error("用户名、邮箱或手机号已被使用");
    }
    return sqlite3_last_insert_rowid(database_);
}

void SqliteAuthStorage::UpdateUser(const auth::UserRecord& user)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "UPDATE users SET username=?1, stored_password=?2, email=?3, phone=?4, "
                        "register_time=?5, auth=?6 WHERE id=?7");
    statement.BindText(1, user.GetUsername());
    statement.BindText(2, user.GetStoredPassword());
    statement.BindText(3, user.GetEmail());
    statement.BindText(4, user.GetPhone());
    statement.BindInt64(5, user.GetRegisterTime());
    statement.BindInt64(6, static_cast<std::int32_t>(user.GetAuth()));
    statement.BindInt64(7, user.GetId());
    statement.StepDone();
}

std::optional<auth::LoginRecord> SqliteAuthStorage::FindLogin(const auth::SessionProof& proof)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(
        database_,
        "SELECT l.id, l.login_code, l.device_name, l.client_kind, l.login_time, "
        "l.last_login_time, l.expired_time, l.login_district, l.type, u.id, l.cached_username, "
        "l.cached_password, l.cached_email, l.cached_phone, l.cached_register_time, l.cached_auth "
        "FROM logins l JOIN users u ON u.id=l.user_id "
        "WHERE l.login_code=?1 AND l.device_name=?2");
    statement.BindText(1, proof.GetLoginCode());
    statement.BindText(2, proof.GetDeviceName());
    return statement.StepRow() ? std::optional<auth::LoginRecord>(ReadLogin(statement.Get()))
                               : std::nullopt;
}

void SqliteAuthStorage::InsertLogin(const auth::LoginRecord& login)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(
        database_,
        "INSERT INTO logins(login_code, device_name, client_kind, login_time, last_login_time, "
        "expired_time, login_district, type, user_id, cached_username, cached_password, cached_email, "
        "cached_phone, cached_register_time, cached_auth) "
        "VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)");
    const auto& user = login.GetUser();
    statement.BindText(1, login.GetLoginCode());
    statement.BindText(2, login.GetDeviceName());
    statement.BindText(3, login.GetClientKind());
    statement.BindInt64(4, login.GetLoginTime());
    statement.BindInt64(5, login.GetLastLoginTime());
    statement.BindInt64(6, login.GetExpiredTime());
    statement.BindText(7, login.GetLoginDistrict());
    statement.BindInt64(8, static_cast<std::int32_t>(login.GetType()));
    statement.BindInt64(9, user.GetId());
    statement.BindText(10, user.GetUsername());
    statement.BindText(11, user.GetStoredPassword());
    statement.BindText(12, user.GetEmail());
    statement.BindText(13, user.GetPhone());
    statement.BindInt64(14, user.GetRegisterTime());
    statement.BindInt64(15, static_cast<std::int32_t>(user.GetAuth()));
    statement.StepDone();
}

void SqliteAuthStorage::UpdateLogin(const auth::LoginRecord& login)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "UPDATE logins SET last_login_time=?1, expired_time=?2 WHERE id=?3");
    statement.BindInt64(1, login.GetLastLoginTime());
    statement.BindInt64(2, login.GetExpiredTime());
    statement.BindInt64(3, login.GetId());
    statement.StepDone();
}

void SqliteAuthStorage::ExpireLogins(
    std::int64_t userId, const std::optional<std::string>& clientKind)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    if (clientKind)
    {
        Statement statement(database_, "DELETE FROM logins WHERE user_id=?1 AND client_kind=?2");
        statement.BindInt64(1, userId);
        statement.BindText(2, *clientKind);
        statement.StepDone();
    }
    else
    {
        Statement statement(database_, "DELETE FROM logins WHERE user_id=?1");
        statement.BindInt64(1, userId);
        statement.StepDone();
    }
}

void SqliteAuthStorage::UpdateCachedAuth(std::int64_t userId, auth::Permission permission)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, "UPDATE logins SET cached_auth=?1 WHERE user_id=?2");
    statement.BindInt64(1, static_cast<std::int32_t>(permission));
    statement.BindInt64(2, userId);
    statement.StepDone();
}

std::vector<std::int64_t> SqliteAuthStorage::GetUserTypes(std::int64_t userId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, "SELECT type_id FROM user_types WHERE user_id=?1 ORDER BY type_id");
    statement.BindInt64(1, userId);
    std::vector<std::int64_t> types;
    while (statement.StepRow())
    {
        types.push_back(sqlite3_column_int64(statement.Get(), 0));
    }
    return types;
}

std::vector<auth::ResourceType> SqliteAuthStorage::FindTypes(const std::vector<std::string>& names)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    std::vector<auth::ResourceType> types;
    for (const auto& name : names)
    {
        Statement statement(database_,
                            "SELECT id, name, description FROM resource_types WHERE name=?1");
        statement.BindText(1, name);
        if (statement.StepRow())
        {
            auth::ResourceType type;
            type.SetId(sqlite3_column_int64(statement.Get(), 0));
            type.SetName(TextColumn(statement.Get(), 1));
            type.SetDescription(TextColumn(statement.Get(), 2));
            types.push_back(std::move(type));
        }
    }
    return types;
}

void SqliteAuthStorage::AddUserType(std::int64_t userId, std::int64_t typeId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "INSERT OR IGNORE INTO user_types(user_id, type_id) VALUES(?1, ?2)");
    statement.BindInt64(1, userId);
    statement.BindInt64(2, typeId);
    statement.StepDone();
}

void SqliteAuthStorage::RemoveUserType(std::int64_t userId, std::int64_t typeId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, "DELETE FROM user_types WHERE user_id=?1 AND type_id=?2");
    statement.BindInt64(1, userId);
    statement.BindInt64(2, typeId);
    statement.StepDone();
}

bool SqliteAuthStorage::RegisterRelayHost(
    std::int64_t userId, const std::string& hostId, const std::string& deviceName)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement insert(database_,
                     "INSERT OR IGNORE INTO relay_hosts(host_id, owner_user_id, device_name) "
                     "VALUES(?1, ?2, ?3)");
    insert.BindText(1, hostId);
    insert.BindInt64(2, userId);
    insert.BindText(3, deviceName);
    insert.StepDone();
    Statement lookup(database_, "SELECT owner_user_id FROM relay_hosts WHERE host_id=?1");
    lookup.BindText(1, hostId);
    return lookup.StepRow() && sqlite3_column_int64(lookup.Get(), 0) == userId;
}

bool SqliteAuthStorage::CreateRelayPairingCode(
    std::int64_t userId, const std::string& hostId, const std::string& code,
    std::int64_t expiresAt)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement owner(database_,
                    "SELECT 1 FROM relay_hosts WHERE host_id=?1 AND owner_user_id=?2");
    owner.BindText(1, hostId);
    owner.BindInt64(2, userId);
    if (!owner.StepRow())
    {
        return false;
    }
    Statement cleanup(database_, "DELETE FROM relay_pairing_codes WHERE expires_at<=?1");
    cleanup.BindInt64(1, expiresAt - 300);
    cleanup.StepDone();
    Statement insert(database_,
                     "INSERT INTO relay_pairing_codes(code, host_id, owner_user_id, expires_at) "
                     "VALUES(?1, ?2, ?3, ?4)");
    insert.BindText(1, code);
    insert.BindText(2, hostId);
    insert.BindInt64(3, userId);
    insert.BindInt64(4, expiresAt);
    insert.StepDone();
    return true;
}

std::optional<std::string> SqliteAuthStorage::RedeemRelayPairingCode(
    std::int64_t userId, const std::string& code, std::int64_t now)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement lookup(database_,
                     "SELECT host_id, owner_user_id FROM relay_pairing_codes "
                     "WHERE code=?1 AND expires_at>?2");
    lookup.BindText(1, code);
    lookup.BindInt64(2, now);
    if (!lookup.StepRow())
    {
        return std::nullopt;
    }
    const auto hostId = TextColumn(lookup.Get(), 0);
    const auto ownerUserId = sqlite3_column_int64(lookup.Get(), 1);
    if (ownerUserId == userId)
    {
        return std::nullopt;
    }
    Statement grant(database_,
                    "INSERT OR IGNORE INTO relay_host_viewers(host_id, viewer_user_id) "
                    "VALUES(?1, ?2)");
    grant.BindText(1, hostId);
    grant.BindInt64(2, userId);
    grant.StepDone();
    Statement remove(database_, "DELETE FROM relay_pairing_codes WHERE code=?1");
    remove.BindText(1, code);
    remove.StepDone();
    return hostId;
}

bool SqliteAuthStorage::CanViewRelayHost(std::int64_t userId, const std::string& hostId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "SELECT 1 FROM relay_hosts h WHERE h.host_id=?1 AND "
                        "(h.owner_user_id=?2 OR EXISTS (SELECT 1 FROM relay_host_viewers v "
                        "WHERE v.host_id=h.host_id AND v.viewer_user_id=?2))");
    statement.BindText(1, hostId);
    statement.BindInt64(2, userId);
    return statement.StepRow();
}

bool SqliteAuthStorage::CreateGuestInvite(std::int64_t owner, const std::string& hostId,
                                         const std::string& proof)
{
    bool created = false;
    RunTransaction([&] {
        Statement cleanup(database_,
                          "DELETE FROM relay_guests WHERE token_hash IS NULL AND (expires_at<=unixepoch() "
                          "OR host_id IN (SELECT host_id FROM relay_hosts WHERE host_id=?1 AND owner_user_id=?2))");
        cleanup.BindText(1, hostId);
        cleanup.BindInt64(2, owner);
        cleanup.StepDone();
        Statement insert(database_,
                         "INSERT INTO relay_guests(proof,host_id,expires_at) "
                         "SELECT ?1,host_id,unixepoch()+300 FROM relay_hosts WHERE host_id=?2 AND owner_user_id=?3");
        insert.BindText(1, proof);
        insert.BindText(2, hostId);
        insert.BindInt64(3, owner);
        insert.StepDone();
        created = sqlite3_changes(database_) == 1;
    });
    return created;
}

std::optional<RelayGuest> SqliteAuthStorage::RedeemGuestInvite(
    const std::string& proof, const std::string& name, const std::string& tokenHash)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement redeem(database_,
                     "UPDATE relay_guests SET device_name=?1,token_hash=?2 "
                     "WHERE proof=?3 AND token_hash IS NULL AND expires_at>unixepoch() "
                     "RETURNING host_id,expires_at");
    redeem.BindText(1, name);
    redeem.BindText(2, tokenHash);
    redeem.BindText(3, proof);
    if (!redeem.StepRow())
    {
        return std::nullopt;
    }
    RelayGuest guest{proof, TextColumn(redeem.Get(), 0), name, sqlite3_column_int64(redeem.Get(), 1)};
    redeem.StepDone();
    return guest;
}

std::optional<RelayGuest> SqliteAuthStorage::FindGuest(const std::string& hostId,
                                                       const std::string& tokenHash)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement lookup(database_,
                     "SELECT g.proof,g.device_name,g.expires_at FROM relay_guests g "
                     "JOIN relay_hosts h ON h.host_id=g.host_id "
                     "LEFT JOIN relay_user_status s ON s.user_id=h.owner_user_id "
                     "WHERE g.host_id=?1 AND g.token_hash=?2 AND coalesce(s.disabled,0)=0");
    lookup.BindText(1, hostId);
    lookup.BindText(2, tokenHash);
    if (!lookup.StepRow())
    {
        return std::nullopt;
    }
    return RelayGuest{TextColumn(lookup.Get(), 0), hostId, TextColumn(lookup.Get(), 1),
                      sqlite3_column_int64(lookup.Get(), 2)};
}

std::vector<RelayGuest> SqliteAuthStorage::ListGuests(std::int64_t owner, const std::string& hostId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement lookup(database_,
                     "SELECT g.proof,g.device_name,g.expires_at FROM relay_guests g "
                     "JOIN relay_hosts h ON h.host_id=g.host_id WHERE g.host_id=?1 AND h.owner_user_id=?2 "
                     "AND (g.token_hash IS NOT NULL OR g.expires_at>unixepoch()) ORDER BY g.expires_at DESC");
    lookup.BindText(1, hostId);
    lookup.BindInt64(2, owner);
    std::vector<RelayGuest> guests;
    while (lookup.StepRow())
    {
        guests.push_back({TextColumn(lookup.Get(), 0), hostId, TextColumn(lookup.Get(), 1),
                          sqlite3_column_int64(lookup.Get(), 2)});
    }
    return guests;
}

bool SqliteAuthStorage::RevokeGuest(std::int64_t owner, const std::string& hostId,
                                   const std::string& proof)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement remove(database_,
                     "DELETE FROM relay_guests WHERE proof=?1 AND host_id IN "
                     "(SELECT host_id FROM relay_hosts WHERE host_id=?2 AND owner_user_id=?3)");
    remove.BindText(1, proof);
    remove.BindText(2, hostId);
    remove.BindInt64(3, owner);
    remove.StepDone();
    return sqlite3_changes(database_) == 1;
}

bool SqliteAuthStorage::RevokeRelayHostViewer(
    std::int64_t ownerUserId, std::int64_t viewerUserId, const std::string& hostId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement owner(database_,
                    "SELECT 1 FROM relay_hosts WHERE host_id=?1 AND owner_user_id=?2");
    owner.BindText(1, hostId);
    owner.BindInt64(2, ownerUserId);
    if (!owner.StepRow())
    {
        return false;
    }
    Statement remove(database_,
                     "DELETE FROM relay_host_viewers WHERE host_id=?1 AND viewer_user_id=?2");
    remove.BindText(1, hostId);
    remove.BindInt64(2, viewerUserId);
    remove.StepDone();
    return sqlite3_changes(database_) > 0;
}

bool SqliteAuthStorage::IsUserDisabled(std::int64_t userId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, "SELECT disabled FROM relay_user_status WHERE user_id=?1");
    statement.BindInt64(1, userId);
    return statement.StepRow() && sqlite3_column_int(statement.Get(), 0) != 0;
}

bool SqliteAuthStorage::SetUserDisabled(std::int64_t userId, bool disabled)
{
    bool updated = true;
    RunTransaction([&] {
        if (disabled)
        {
            Statement target(database_, "SELECT auth FROM users WHERE id=?1");
            target.BindInt64(1, userId);
            if (!target.StepRow())
            {
                updated = false;
                return;
            }
            const auto permissions = sqlite3_column_int(target.Get(), 0);
            if ((permissions & static_cast<std::int32_t>(auth::Permission::Admin)) != 0)
            {
                Statement administrators(
                    database_,
                    "SELECT COUNT(*) FROM users u LEFT JOIN relay_user_status s "
                    "ON s.user_id=u.id WHERE (u.auth & ?1)!=0 AND COALESCE(s.disabled, 0)=0");
                administrators.BindInt64(
                    1, static_cast<std::int32_t>(auth::Permission::Admin));
                administrators.StepRow();
                if (sqlite3_column_int64(administrators.Get(), 0) <= 1)
                {
                    updated = false;
                    return;
                }
            }
        }
        Statement statement(database_,
                            "INSERT INTO relay_user_status(user_id, disabled) VALUES(?1, ?2) "
                            "ON CONFLICT(user_id) DO UPDATE SET disabled=excluded.disabled");
        statement.BindInt64(1, userId);
        statement.BindInt64(2, disabled ? 1 : 0);
        statement.StepDone();
    });
    return updated;
}

void SqliteAuthStorage::ExpireLogin(const std::string& loginCode, const std::string& deviceName)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_, "DELETE FROM logins WHERE login_code=?1 AND device_name=?2");
    statement.BindText(1, loginCode);
    statement.BindText(2, deviceName);
    statement.StepDone();
}

std::vector<RelayLoginSummary> SqliteAuthStorage::GetLoginSummaries(std::int64_t userId)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "SELECT device_name, client_kind, login_time, last_login_time, "
                        "expired_time, login_district FROM logins WHERE user_id=?1 "
                        "ORDER BY last_login_time DESC LIMIT 100");
    statement.BindInt64(1, userId);
    std::vector<RelayLoginSummary> sessions;
    while (statement.StepRow())
    {
        sessions.push_back(ReadLoginSummary(statement.Get()));
    }
    return sessions;
}

void SqliteAuthStorage::AppendAuditLog(
    std::int64_t actorUserId, const std::string& action, std::int64_t targetUserId,
    const std::string& details)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "INSERT INTO relay_audit_logs(actor_user_id, action, target_user_id, details) "
                        "VALUES(?1, ?2, ?3, ?4)");
    statement.BindInt64(1, actorUserId);
    statement.BindText(2, action.substr(0, 80));
    statement.BindInt64(3, targetUserId);
    statement.BindText(4, details.substr(0, 512));
    statement.StepDone();
    sqlite3_exec(database_,
                 "DELETE FROM relay_audit_logs WHERE id <= "
                 "COALESCE((SELECT MAX(id)-5000 FROM relay_audit_logs), 0)",
                 nullptr, nullptr, nullptr);
}

std::vector<RelayAuditLog> SqliteAuthStorage::GetAuditLogs(std::size_t limit)
{
    std::lock_guard<std::recursive_mutex> lock(mutex_);
    Statement statement(database_,
                        "SELECT id, created_at, actor_user_id, action, target_user_id, details "
                        "FROM relay_audit_logs ORDER BY id DESC LIMIT ?1");
    statement.BindInt64(1, static_cast<std::int64_t>(std::min<std::size_t>(limit, 500)));
    std::vector<RelayAuditLog> entries;
    while (statement.StepRow())
    {
        entries.push_back(ReadAuditLog(statement.Get()));
    }
    return entries;
}
