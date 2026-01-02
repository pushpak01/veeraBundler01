// src/database/DatabaseManager.ts
import sqlite3 from 'sqlite3';
import { UserOperation } from '../types/index';
import fs from 'fs';
import path from 'path';

export class DatabaseManager {
    private db: sqlite3.Database;
    private dbPath: string;

    constructor(databasePath: string = './bundler.db') {
        this.dbPath = databasePath;
        this.db = new sqlite3.Database(databasePath);
        console.log(`📂 Database initialized at: ${path.resolve(databasePath)}`);
        this.initializeDatabase();
    }

    private initializeDatabase(): void {
        console.log('🔄 Initializing database schema...');

        // First, create the core tables
        this.createCoreTables();

        // Then check and fix any schema issues
        setTimeout(() => this.verifyAndFixSchema(), 500);
    }

    private createCoreTables(): void {
        const coreSchema = `
            -- Main user operations table - MUST MATCH types/index.ts UserOperation interface
            CREATE TABLE IF NOT EXISTS user_operations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_op_hash TEXT UNIQUE NOT NULL,
                sender TEXT NOT NULL,
                nonce TEXT NOT NULL,
                init_code TEXT,
                call_data TEXT NOT NULL,
                call_gas_limit TEXT NOT NULL,
                verification_gas_limit TEXT NOT NULL,
                pre_verification_gas TEXT NOT NULL,
                max_fee_per_gas TEXT NOT NULL,
                max_priority_fee_per_gas TEXT NOT NULL,
                paymaster_and_data TEXT,
                signature TEXT NOT NULL,
                status TEXT DEFAULT 'pending',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                submitted_at DATETIME,
                confirmed_at DATETIME,
                tx_hash TEXT,
                gas_used TEXT,
                gas_cost TEXT,
                error_message TEXT
            );

            -- Indexes for user operations
            CREATE INDEX IF NOT EXISTS idx_user_ops_status ON user_operations(status);
            CREATE INDEX IF NOT EXISTS idx_user_ops_sender ON user_operations(sender);
            CREATE INDEX IF NOT EXISTS idx_user_ops_nonce ON user_operations(sender, nonce);
            CREATE INDEX IF NOT EXISTS idx_user_ops_created ON user_operations(created_at);
            CREATE INDEX IF NOT EXISTS idx_user_ops_hash ON user_operations(user_op_hash);
        `;

        this.db.exec(coreSchema, (err: any) => {
            if (err) {
                console.error('❌ Error creating core tables:', err.message);
                console.error('SQL Error:', err);
                this.tryEmergencyFix();
            } else {
                console.log('✅ Core tables created successfully');
            }
        });
    }

    private verifyAndFixSchema(): void {
        console.log('🔍 Verifying database schema...');

        // Check if user_operations table exists
        this.db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='user_operations'", (err: any, row: any) => {
            if (err || !row) {
                console.error('❌ user_operations table does not exist!');
                this.createCoreTables();
                return;
            }

            // Check table structure
            this.db.all("PRAGMA table_info(user_operations)", (err: any, rows: any[]) => {
                if (err) {
                    console.error('❌ Error checking table structure:', err.message);
                    return;
                }

                console.log(`📋 user_operations table has ${rows.length} columns`);

                // Check for critical columns
                const criticalColumns = [
                    { name: 'user_op_hash', type: 'TEXT' },
                    { name: 'sender', type: 'TEXT' },
                    { name: 'nonce', type: 'TEXT' },
                    { name: 'init_code', type: 'TEXT' },
                    { name: 'call_data', type: 'TEXT' }
                ];

                let hasAllColumns = true;

                for (const critCol of criticalColumns) {
                    const exists = rows.some(row => row.name === critCol.name);
                    if (!exists) {
                        console.error(`❌ Missing critical column: ${critCol.name}`);
                        this.addColumnIfMissing(critCol.name, critCol.type);
                        hasAllColumns = false;
                    }
                }

                if (hasAllColumns) {
                    console.log('✅ All critical columns present');
                }
            });
        });
    }

    private addColumnIfMissing(columnName: string, columnType: string): void {
        console.log(`➕ Attempting to add missing column: ${columnName} ${columnType}`);

        // Special handling for init_code which was causing the error
        if (columnName === 'init_code') {
            this.db.run(`ALTER TABLE user_operations ADD COLUMN init_code TEXT`, (err: any) => {
                if (err) {
                    if (err.message.includes('duplicate column name')) {
                        console.log(`✅ Column ${columnName} already exists`);
                    } else {
                        console.error(`❌ Error adding column ${columnName}:`, err.message);
                        // Try a different approach - recreate table
                        this.recreateTableWithColumn(columnName, columnType);
                    }
                } else {
                    console.log(`✅ Column ${columnName} added successfully`);
                }
            });
        } else {
            this.db.run(`ALTER TABLE user_operations ADD COLUMN ${columnName} ${columnType}`, (err: any) => {
                if (err && !err.message.includes('duplicate column name')) {
                    console.error(`❌ Error adding column ${columnName}:`, err.message);
                } else {
                    console.log(`✅ Column ${columnName} handled`);
                }
            });
        }
    }

    private recreateTableWithColumn(columnName: string, columnType: string): void {
        console.log(`🔄 Recreating table to add ${columnName}...`);

        // Create a temporary table with the new schema
        const tempSchema = `
            CREATE TABLE user_operations_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_op_hash TEXT UNIQUE NOT NULL,
                sender TEXT NOT NULL,
                nonce TEXT NOT NULL,
                init_code TEXT,
                call_data TEXT NOT NULL,
                call_gas_limit TEXT NOT NULL,
                verification_gas_limit TEXT NOT NULL,
                pre_verification_gas TEXT NOT NULL,
                max_fee_per_gas TEXT NOT NULL,
                max_priority_fee_per_gas TEXT NOT NULL,
                paymaster_and_data TEXT,
                signature TEXT NOT NULL,
                status TEXT DEFAULT 'pending',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                submitted_at DATETIME,
                confirmed_at DATETIME,
                tx_hash TEXT,
                gas_used TEXT,
                gas_cost TEXT,
                error_message TEXT
            )
        `;

        this.db.serialize(() => {
            // Create new table
            this.db.run(tempSchema, (err: any) => {
                if (err) {
                    console.error('❌ Error creating new table:', err.message);
                    return;
                }

                console.log('✅ New table created');

                // Copy data if old table exists
                this.db.run(`
                    INSERT INTO user_operations_new
                    SELECT * FROM user_operations
                `, (err: any) => {
                    if (err) {
                        console.log('ℹ️ No data to copy or error copying:', err.message);
                    }

                    // Drop old table and rename new one
                    this.db.run('DROP TABLE user_operations', () => {
                        this.db.run('ALTER TABLE user_operations_new RENAME TO user_operations', () => {
                            console.log('✅ Table successfully recreated with all columns');
                        });
                    });
                });
            });
        });
    }

    private tryEmergencyFix(): void {
        console.log('🚨 Attempting emergency database fix...');

        // Try to create just the bare minimum table
        const emergencySchema = `
            CREATE TABLE IF NOT EXISTS user_operations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_op_hash TEXT UNIQUE NOT NULL,
                sender TEXT NOT NULL,
                nonce TEXT NOT NULL,
                init_code TEXT,
                call_data TEXT NOT NULL,
                call_gas_limit TEXT NOT NULL,
                verification_gas_limit TEXT NOT NULL,
                pre_verification_gas TEXT NOT NULL,
                max_fee_per_gas TEXT NOT NULL,
                max_priority_fee_per_gas TEXT NOT NULL,
                paymaster_and_data TEXT,
                signature TEXT NOT NULL,
                status TEXT DEFAULT 'pending'
            )
        `;

        this.db.exec(emergencySchema, (err: any) => {
            if (err) {
                console.error('❌ Emergency fix failed:', err.message);
            } else {
                console.log('✅ Emergency table created');
            }
        });
    }

    async saveUserOperation(userOp: UserOperation, userOpHash: string): Promise<void> {
        console.log(`💾 Saving UserOperation: ${userOpHash.substring(0, 16)}...`);
        console.log(`   Sender: ${userOp.sender}`);
        console.log(`   Has initCode: ${userOp.initCode ? 'Yes (' + userOp.initCode.length + ' chars)' : 'No'}`);

        return new Promise((resolve, reject) => {
            // Prepare the SQL statement with ALL required columns
            const sql = `
                INSERT INTO user_operations (
                    user_op_hash, sender, nonce, init_code, call_data,
                    call_gas_limit, verification_gas_limit, pre_verification_gas,
                    max_fee_per_gas, max_priority_fee_per_gas, paymaster_and_data,
                    signature, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;

            // Prepare the values - ensure initCode is properly handled
            const initCodeValue = userOp.initCode && userOp.initCode !== '0x' ? userOp.initCode : null;

            const params = [
                userOpHash,
                userOp.sender,
                userOp.nonce,
                initCodeValue,
                userOp.callData,
                userOp.callGasLimit,
                userOp.verificationGasLimit,
                userOp.preVerificationGas,
                userOp.maxFeePerGas,
                userOp.maxPriorityFeePerGas,
                userOp.paymasterAndData || null,
                userOp.signature,
                'pending'
            ];

            // Debug logging
            console.log(`   SQL params prepared, init_code: ${initCodeValue ? 'set' : 'null'}`);

            const stmt = this.db.prepare(sql);

            stmt.run(params, function(this: any, err: Error | null) {
                if (err) {
                    console.error('❌ Database save error:', err.message);
                    console.error('SQL Error details:', err);
                    console.error('SQL statement:', sql);
                    console.error('Parameters:', params.map((p, i) => `${i}: ${p}`).join(', '));

                    // Try to get more info about the table structure
                    this.db.all("PRAGMA table_info(user_operations)", (err: any, rows: any) => {
                        if (!err) {
                            console.error('Current table structure:', rows);
                        }
                    });

                    reject(err);
                } else {
                    console.log(`✅ UserOperation saved successfully: ${userOpHash}`);
                    console.log(`   Last insert ID: ${this.lastID}`);
                    resolve();
                }
            });

            stmt.finalize();
        });
    }

    async saveBundle(bundleHash: string, txHash: string, userOpHashes: string[]): Promise<number> {
        return new Promise((resolve, reject) => {
            this.db.run(
                `INSERT INTO bundles (bundle_hash, tx_hash, user_op_count, status) VALUES (?, ?, ?, 'submitted')`,
                [bundleHash, txHash, userOpHashes.length],
                function(this: any, err: any) {
                    if (err) reject(err);
                    else resolve(this.lastID);
                }
            );
        });
    }

    async updateBundleStatus(
        bundleHash: string,
        status: string,
        blockNumber?: number,
        totalGasUsed?: string,
        totalGasCost?: string
    ): Promise<void> {
        return new Promise((resolve, reject) => {
            let query = `UPDATE bundles SET status = ?`;
            const params: any[] = [status];

            if (blockNumber !== undefined) {
                query += ', block_number = ?';
                params.push(blockNumber);
            }
            if (totalGasUsed) {
                query += ', total_gas_used = ?';
                params.push(totalGasUsed);
            }
            if (totalGasCost) {
                query += ', total_gas_cost = ?';
                params.push(totalGasCost);
            }
            if (status === 'confirmed') {
                query += ', confirmed_at = CURRENT_TIMESTAMP';
            }

            query += ' WHERE bundle_hash = ?';
            params.push(bundleHash);

            this.db.run(query, params, (err: any) => {
                if (err) reject(err);
                else resolve();
            });
        });
    }

    async getUserOperationByHash(userOpHash: string): Promise<any> {
        return new Promise((resolve, reject) => {
            this.db.get(
                `SELECT * FROM user_operations WHERE user_op_hash = ?`,
                [userOpHash],
                (err: any, row: any) => {
                    if (err) reject(err);
                    else resolve(row);
                }
            );
        });
    }

    async getPendingUserOperations(limit: number = 100): Promise<any[]> {
        return new Promise((resolve, reject) => {
            this.db.all(
                `SELECT * FROM user_operations WHERE status = 'pending' ORDER BY created_at ASC LIMIT ?`,
                [limit],
                (err: any, rows: any) => {
                    if (err) reject(err);
                    else resolve(rows);
                }
            );
        });
    }

    async updateUserOperationStatus(
        userOpHash: string,
        status: string,
        txHash?: string,
        gasUsed?: string,
        gasCost?: string,
        errorMessage?: string
    ): Promise<void> {
        return new Promise((resolve, reject) => {
            let query = `UPDATE user_operations SET status = ?`;
            const params: any[] = [status];

            if (txHash) {
                query += ', tx_hash = ?';
                params.push(txHash);
            }
            if (gasUsed) {
                query += ', gas_used = ?';
                params.push(gasUsed);
            }
            if (gasCost) {
                query += ', gas_cost = ?';
                params.push(gasCost);
            }
            if (errorMessage) {
                query += ', error_message = ?';
                params.push(errorMessage);
            }
            if (status === 'submitted') {
                query += ', submitted_at = CURRENT_TIMESTAMP';
            } else if (status === 'confirmed') {
                query += ', confirmed_at = CURRENT_TIMESTAMP';
            }

            query += ' WHERE user_op_hash = ?';
            params.push(userOpHash);

            this.db.run(query, params, (err: any) => {
                if (err) reject(err);
                else resolve();
            });
        });
    }

    async getTotalUserOps(): Promise<number> {
        return new Promise((resolve, reject) => {
            this.db.get(
                'SELECT COUNT(*) as count FROM user_operations',
                (err: any, row: any) => {
                    if (err) {
                        console.error('Error getting total UserOps:', err);
                        resolve(0);
                    } else {
                        resolve(row?.count || 0);
                    }
                }
            );
        });
    }

    async getSuccessfulOpsCount(): Promise<number> {
        return new Promise((resolve, reject) => {
            this.db.get(
                "SELECT COUNT(*) as count FROM user_operations WHERE status = 'confirmed'",
                (err: any, row: any) => {
                    if (err) {
                        console.error('Error getting successful UserOps:', err);
                        resolve(0);
                    } else {
                        resolve(row?.count || 0);
                    }
                }
            );
        });
    }

    async getMempoolStats(): Promise<{
        total: number;
        pending: number;
        confirmed: number;
        failed: number;
    }> {
        return new Promise((resolve, reject) => {
            this.db.get(`
                SELECT
                    COUNT(*) as total,
                    SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
                    SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
                    SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
                FROM user_operations
            `, (err: any, row: any) => {
                if (err) reject(err);
                else resolve({
                    total: row?.total || 0,
                    pending: row?.pending || 0,
                    confirmed: row?.confirmed || 0,
                    failed: row?.failed || 0
                });
            });
        });
    }

    async getRecentUserOps(limit: number = 10): Promise<any[]> {
        return new Promise((resolve, reject) => {
            this.db.all(`
                SELECT
                    user_op_hash,
                    sender,
                    nonce,
                    status,
                    created_at,
                    tx_hash,
                    gas_used,
                    gas_cost
                FROM user_operations
                ORDER BY created_at DESC
                LIMIT ?
            `, [limit], (err: any, rows: any) => {
                if (err) reject(err);
                else resolve(rows);
            });
        });
    }

    async initialize(): Promise<void> {
        return new Promise((resolve) => {
            console.log('✅ DatabaseManager initialized');
            resolve();
        });
    }

    async close(): Promise<void> {
        return new Promise((resolve) => {
            this.db.close((err: any) => {
                if (err) {
                    console.error('Error closing database:', err);
                } else {
                    console.log('✅ Database connection closed');
                }
                resolve();
            });
        });
    }

    async clearPendingUserOps(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.db.run(
                "UPDATE user_operations SET status = 'failed', error_message = 'Cleared on restart' WHERE status = 'pending'",
                (err: any) => {
                    if (err) reject(err);
                    else {
                        console.log('✅ Cleared pending UserOperations');
                        resolve();
                    }
                }
            );
        });
    }

    async healthCheck(): Promise<boolean> {
        return new Promise((resolve) => {
            this.db.get('SELECT 1 as health', (err: any) => {
                if (err) {
                    console.error('Database health check failed:', err);
                    resolve(false);
                } else {
                    resolve(true);
                }
            });
        });
    }

    async debugTableInfo(): Promise<void> {
        return new Promise((resolve) => {
            this.db.all("PRAGMA table_info(user_operations)", (err: any, rows: any[]) => {
                if (err) {
                    console.error('Error getting table info:', err);
                } else {
                    console.log('📋 user_operations table structure:');
                    console.log('='.repeat(50));
                    rows.forEach(row => {
                        console.log(`  ${row.name} (${row.type}) ${row.notnull ? 'NOT NULL' : ''} ${row.pk ? 'PRIMARY KEY' : ''}`);
                    });
                    console.log('='.repeat(50));
                }
                resolve();
            });
        });
    }
}
