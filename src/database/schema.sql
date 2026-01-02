-- src/database/schema.sql
-- Real database schema for production
-- Match this with DatabaseManager.ts initialization

-- User Operations Table - Stores all UserOperations received by the bundler
CREATE TABLE IF NOT EXISTS user_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_op_hash VARCHAR(66) UNIQUE NOT NULL,         -- Hash of the UserOperation
    sender VARCHAR(42) NOT NULL,                      -- Smart account address
    nonce VARCHAR(66) NOT NULL,                       -- Account nonce
    init_code TEXT,                                   -- Factory and init code for account creation (NULL if already deployed)
    call_data TEXT NOT NULL,                          -- Encoded function call data
    call_gas_limit VARCHAR(66) NOT NULL,              -- Gas limit for the call
    verification_gas_limit VARCHAR(66) NOT NULL,      -- Gas limit for verification
    pre_verification_gas VARCHAR(66) NOT NULL,        -- Gas for pre-verification
    max_fee_per_gas VARCHAR(66) NOT NULL,             -- Maximum fee per gas
    max_priority_fee_per_gas VARCHAR(66) NOT NULL,    -- Maximum priority fee per gas
    paymaster_and_data TEXT,                          -- Paymaster address and data (NULL if no paymaster)
    signature TEXT NOT NULL,                          -- User's signature
    status VARCHAR(20) DEFAULT 'pending' CHECK(status IN ('pending', 'submitted', 'confirmed', 'failed')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,    -- When UserOp was received
    submitted_at DATETIME,                            -- When UserOp was submitted to chain
    confirmed_at DATETIME,                            -- When UserOp was confirmed on chain
    tx_hash VARCHAR(66),                              -- Transaction hash
    gas_used VARCHAR(66),                             -- Gas actually used
    gas_cost VARCHAR(66),                             -- Total gas cost (wei)
    error_message TEXT                                -- Error message if failed
);

-- Indexes for faster queries
CREATE INDEX IF NOT EXISTS idx_user_operations_sender ON user_operations(sender);
CREATE INDEX IF NOT EXISTS idx_user_operations_status ON user_operations(status);
CREATE INDEX IF NOT EXISTS idx_user_operations_created ON user_operations(created_at);
CREATE INDEX IF NOT EXISTS idx_user_operations_nonce ON user_operations(sender, nonce);

-- Bundles Table - Stores bundled transactions sent to the EntryPoint
CREATE TABLE IF NOT EXISTS bundles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bundle_hash VARCHAR(66) UNIQUE NOT NULL,          -- Hash of the bundle
    tx_hash VARCHAR(66) NOT NULL,                     -- Transaction hash on chain
    user_op_count INTEGER NOT NULL,                   -- Number of UserOps in this bundle
    total_gas_used VARCHAR(66),                       -- Total gas used by bundle
    total_gas_cost VARCHAR(66),                       -- Total gas cost of bundle
    status VARCHAR(20) DEFAULT 'pending' CHECK(status IN ('pending', 'submitted', 'confirmed', 'failed')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,    -- When bundle was created
    submitted_at DATETIME,                            -- When bundle was submitted
    confirmed_at DATETIME,                            -- When bundle was confirmed
    block_number INTEGER                              -- Block number where bundle was mined
);

-- Index for bundles
CREATE INDEX IF NOT EXISTS idx_bundles_status ON bundles(status);
CREATE INDEX IF NOT EXISTS idx_bundles_created ON bundles(created_at);
CREATE INDEX IF NOT EXISTS idx_bundles_block ON bundles(block_number);

-- Junction table linking bundles to user operations
CREATE TABLE IF NOT EXISTS bundle_user_operations (
    bundle_id INTEGER NOT NULL,
    user_op_hash VARCHAR(66) NOT NULL,
    position INTEGER NOT NULL,                        -- Position in the bundle
    PRIMARY KEY (bundle_id, user_op_hash),
    FOREIGN KEY (bundle_id) REFERENCES bundles(id) ON DELETE CASCADE,
    FOREIGN KEY (user_op_hash) REFERENCES user_operations(user_op_hash) ON DELETE CASCADE
);

-- Index for faster lookups
CREATE INDEX IF NOT EXISTS idx_bundle_user_ops_bundle ON bundle_user_operations(bundle_id);
CREATE INDEX IF NOT EXISTS idx_bundle_user_ops_userop ON bundle_user_operations(user_op_hash);

-- Chain status table - Stores current blockchain state
CREATE TABLE IF NOT EXISTS chain_status (
    id INTEGER PRIMARY KEY CHECK(id = 1),             -- Singleton table (only one row)
    chain_id INTEGER NOT NULL,                        -- Current chain ID
    current_block INTEGER NOT NULL,                   -- Latest block number
    base_fee VARCHAR(66) NOT NULL,                    -- Current base fee
    gas_price VARCHAR(66) NOT NULL,                   -- Current gas price
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP     -- Last update time
);

-- Paymaster deposits table - Track paymaster balances
CREATE TABLE IF NOT EXISTS paymaster_deposits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paymaster_address VARCHAR(42) NOT NULL,           -- Paymaster contract address
    deposit_amount VARCHAR(66) NOT NULL,              -- Current deposit amount
    unstaked_amount VARCHAR(66) DEFAULT '0',          -- Unstaked amount (if any)
    last_updated_block INTEGER NOT NULL,              -- Block when last updated
    last_updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(paymaster_address)
);

-- Index for paymaster lookups
CREATE INDEX IF NOT EXISTS idx_paymaster_address ON paymaster_deposits(paymaster_address);

-- Account factory deployments - Track deployed smart accounts
CREATE TABLE IF NOT EXISTS account_deployments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_address VARCHAR(42) UNIQUE NOT NULL,      -- Deployed account address
    owner_address VARCHAR(42) NOT NULL,               -- Owner EOA address
    factory_address VARCHAR(42) NOT NULL,             -- Factory used for deployment
    salt VARCHAR(66) NOT NULL,                        -- Salt used for deployment
    deployed_at DATETIME DEFAULT CURRENT_TIMESTAMP,   -- When account was deployed
    deployment_tx_hash VARCHAR(66),                   -- Transaction hash of deployment
    block_number INTEGER                              -- Block number of deployment
);

-- Indexes for account deployments
CREATE INDEX IF NOT EXISTS idx_account_owner ON account_deployments(owner_address);
CREATE INDEX IF NOT EXISTS idx_account_factory ON account_deployments(factory_address);

-- Failed operations log - For debugging and analysis
CREATE TABLE IF NOT EXISTS failed_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_op_hash VARCHAR(66),                         -- UserOp hash (if available)
    error_type VARCHAR(100) NOT NULL,                 -- Type of error
    error_message TEXT NOT NULL,                      -- Detailed error message
    user_op_data TEXT,                                -- Full UserOperation data
    validation_result TEXT,                           -- Validation result (if any)
    occurred_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Index for error analysis
CREATE INDEX IF NOT EXISTS idx_failed_ops_type ON failed_operations(error_type);
CREATE INDEX IF NOT EXISTS idx_failed_ops_time ON failed_operations(occurred_at);

-- Metrics table - Track bundler performance
CREATE TABLE IF NOT EXISTS bundler_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    metric_date DATE NOT NULL,                        -- Date of metrics
    total_ops_received INTEGER DEFAULT 0,             -- Total UserOps received
    total_ops_successful INTEGER DEFAULT 0,           -- Total successful UserOps
    total_ops_failed INTEGER DEFAULT 0,               -- Total failed UserOps
    avg_gas_used VARCHAR(66),                         -- Average gas used
    avg_gas_cost VARCHAR(66),                         -- Average gas cost
    total_revenue VARCHAR(66),                        -- Total revenue (fees)
    peak_mempool_size INTEGER DEFAULT 0,              -- Peak mempool size
    avg_processing_time_ms INTEGER,                   -- Average processing time
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(metric_date)
);

-- Create a view for daily stats
CREATE VIEW IF NOT EXISTS vw_daily_stats AS
SELECT 
    metric_date,
    total_ops_received,
    total_ops_successful,
    total_ops_failed,
    CAST(total_ops_successful AS FLOAT) / NULLIF(total_ops_received, 0) * 100 as success_rate,
    avg_gas_used,
    avg_gas_cost,
    total_revenue
FROM bundler_metrics
ORDER BY metric_date DESC;

-- Create a view for active paymasters
CREATE VIEW IF NOT EXISTS vw_active_paymasters AS
SELECT 
    pd.paymaster_address,
    pd.deposit_amount,
    COUNT(DISTINCT uo.id) as total_ops_sponsored,
    COUNT(DISTINCT CASE WHEN uo.status = 'confirmed' THEN uo.id END) as successful_ops,
    MAX(uo.created_at) as last_used_at
FROM paymaster_deposits pd
LEFT JOIN user_operations uo ON uo.paymaster_and_data LIKE pd.paymaster_address || '%'
GROUP BY pd.paymaster_address, pd.deposit_amount
ORDER BY total_ops_sponsored DESC;

-- Insert default chain status (Sonic Testnet)
INSERT OR IGNORE INTO chain_status (id, chain_id, current_block, base_fee, gas_price)
VALUES (1, 14601, 0, '0x3B9ACA00', '0x3B9ACA00');

-- Print confirmation
SELECT '✅ Database schema created successfully' as message;
