CREATE TABLE IF NOT EXISTS plan_accounts(
    plan TEXT NOT NULL,
    account TEXT NOT NULL,
    seen INTEGER NOT NULL,
    PRIMARY KEY(plan,account)
);
PRAGMA user_version=2;
