#!/bin/bash

echo "🔧 Fixing all remaining issues..."

# 1. Fix RPCServer.ts metrics method calls
echo "1. Fixing RPCServer.ts metrics calls..."
sed -i '112s/this.metrics.getMetrics()/this.metrics.getMetricsApp()/' src/rpc/RPCServer.ts
sed -i '123s/this.metrics.getMetrics()/this.metrics.getMetricsApp()/' src/rpc/RPCServer.ts

# 2. Fix recordRpcRequest argument types (string → number)
echo "2. Fixing recordRpcRequest argument types..."
# Create a helper function to convert string status to number
cat > /tmp/rpc_fix.js << 'JSFIX'
const fs = require('fs');
const content = fs.readFileSync('src/rpc/RPCServer.ts', 'utf8');
const lines = content.split('\n');

const statusMap = {
  'received': 200,
  'success': 200,
  'error': 500
};

const fixedLines = lines.map(line => {
  if (line.includes('this.metrics.recordRpcRequest(method, ') && line.includes("'")) {
    // Extract the status string
    const match = line.match(/recordRpcRequest\(method,\s*'([^']+)'/);
    if (match) {
      const statusStr = match[1];
      const statusNum = statusMap[statusStr] || 200;
      return line.replace(/'([^']+)'/, statusNum.toString());
    }
  }
  return line;
});

fs.writeFileSync('src/rpc/RPCServer.ts', fixedLines.join('\n'));
console.log('✅ Fixed RPC status codes');
JSFIX

node /tmp/rpc_fix.js

# 3. Add missing methods to DatabaseManager (we need to see the file first)
echo "3. Checking DatabaseManager.ts..."
if [ -f "src/database/DatabaseManager.ts" ]; then
    # Add missing methods if they don't exist
    if ! grep -q "getTotalUserOps" src/database/DatabaseManager.ts; then
        echo "Adding missing database methods..."
        cat >> src/database/DatabaseManager.ts << 'DBMETHODS'

    /**
     * ✅ NEW: Get total number of UserOperations
     */
    async getTotalUserOps(): Promise<number> {
        try {
            const result = await this.db.get('SELECT COUNT(*) as count FROM user_operations');
            return result?.count || 0;
        } catch (error) {
            console.error('Error getting total UserOps:', error);
            return 0;
        }
    }

    /**
     * ✅ NEW: Get count of successful UserOperations
     */
    async getSuccessfulOpsCount(): Promise<number> {
        try {
            const result = await this.db.get(
                'SELECT COUNT(*) as count FROM user_operations WHERE status = ?',
                ['confirmed']
            );
            return result?.count || 0;
        } catch (error) {
            console.error('Error getting successful UserOps:', error);
            return 0;
        }
    }

    /**
     * ✅ NEW: Initialize database tables
     */
    async initialize(): Promise<void> {
        try {
            // Create user_operations table
            await this.db.exec(\`
                CREATE TABLE IF NOT EXISTS user_operations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_op_hash TEXT UNIQUE NOT NULL,
                    sender TEXT NOT NULL,
                    nonce TEXT NOT NULL,
                    call_data TEXT,
                    call_gas_limit TEXT,
                    verification_gas_limit TEXT,
                    pre_verification_gas TEXT,
                    max_fee_per_gas TEXT,
                    max_priority_fee_per_gas TEXT,
                    paymaster_and_data TEXT,
                    signature TEXT,
                    init_code TEXT,
                    status TEXT DEFAULT 'pending',
                    tx_hash TEXT,
                    block_number INTEGER,
                    gas_used TEXT,
                    gas_cost TEXT,
                    error_message TEXT,
                    submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    confirmed_at DATETIME
                )
            \`);

            // Create bundles table
            await this.db.exec(\`
                CREATE TABLE IF NOT EXISTS bundles (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    bundle_hash TEXT UNIQUE NOT NULL,
                    tx_hash TEXT NOT NULL,
                    status TEXT DEFAULT 'pending',
                    block_number INTEGER,
                    gas_used TEXT,
                    gas_cost TEXT,
                    error_message TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    confirmed_at DATETIME
                )
            \`);

            // Create bundle_userops table (junction table)
            await this.db.exec(\`
                CREATE TABLE IF NOT EXISTS bundle_userops (
                    bundle_id INTEGER,
                    user_op_hash TEXT,
                    PRIMARY KEY (bundle_id, user_op_hash),
                    FOREIGN KEY (bundle_id) REFERENCES bundles(id),
                    FOREIGN KEY (user_op_hash) REFERENCES user_operations(user_op_hash)
                )
            \`);

            console.log('✅ Database tables initialized');
        } catch (error) {
            console.error('❌ Database initialization failed:', error);
            throw error;
        }
    }
DBMETHODS
    fi
else
    echo "⚠️ DatabaseManager.ts not found, creating basic one..."
    mkdir -p src/database
    cat > src/database/DatabaseManager.ts << 'BASICDB'
import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';

export class DatabaseManager {
    private db: Database | null = null;
    private dbPath: string;

    constructor(dbPath: string = './bundler.db') {
        this.dbPath = dbPath;
    }

    async initialize(): Promise<void> {
        try {
            this.db = await open({
                filename: this.dbPath,
                driver: sqlite3.Database
            });

            // Create tables
            await this.db.exec(\`
                CREATE TABLE IF NOT EXISTS user_operations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_op_hash TEXT UNIQUE NOT NULL,
                    sender TEXT NOT NULL,
                    nonce TEXT NOT NULL,
                    call_data TEXT,
                    call_gas_limit TEXT,
                    verification_gas_limit TEXT,
                    pre_verification_gas TEXT,
                    max_fee_per_gas TEXT,
                    max_priority_fee_per_gas TEXT,
                    paymaster_and_data TEXT,
                    signature TEXT,
                    init_code TEXT,
                    status TEXT DEFAULT 'pending',
                    tx_hash TEXT,
                    block_number INTEGER,
                    gas_used TEXT,
                    gas_cost TEXT,
                    error_message TEXT,
                    submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    confirmed_at DATETIME
                )
            \`);

            console.log('✅ Database initialized');
        } catch (error) {
            console.error('❌ Database initialization failed:', error);
            throw error;
        }
    }

    async saveUserOperation(userOp: any): Promise<boolean> {
        if (!this.db) throw new Error('Database not initialized');

        try {
            await this.db.run(\`
                INSERT OR REPLACE INTO user_operations (
                    user_op_hash, sender, nonce, call_data, call_gas_limit,
                    verification_gas_limit, pre_verification_gas, max_fee_per_gas,
                    max_priority_fee_per_gas, paymaster_and_data, signature, init_code, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            \`, [
                userOp.userOpHash,
                userOp.sender,
                userOp.nonce,
                userOp.callData,
                userOp.callGasLimit,
                userOp.verificationGasLimit,
                userOp.preVerificationGas,
                userOp.maxFeePerGas,
                userOp.maxPriorityFeePerGas,
                userOp.paymasterAndData,
                userOp.signature,
                userOp.initCode,
                userOp.status || 'pending'
            ]);
            return true;
        } catch (error) {
            console.error('Error saving UserOperation:', error);
            return false;
        }
    }

    async getUserOperationByHash(userOpHash: string): Promise<any> {
        if (!this.db) throw new Error('Database not initialized');

        try {
            return await this.db.get(
                'SELECT * FROM user_operations WHERE user_op_hash = ?',
                [userOpHash]
            );
        } catch (error) {
            console.error('Error getting UserOperation:', error);
            return null;
        }
    }

    async updateUserOperationStatus(userOpHash: string, status: string, txHash?: string, blockNumber?: number, gasUsed?: string, gasCost?: string): Promise<boolean> {
        if (!this.db) throw new Error('Database not initialized');

        try {
            const updates: string[] = ['status = ?'];
            const params: any[] = [status];

            if (txHash) {
                updates.push('tx_hash = ?');
                params.push(txHash);
            }
            if (blockNumber) {
                updates.push('block_number = ?');
                params.push(blockNumber);
            }
            if (gasUsed) {
                updates.push('gas_used = ?');
                params.push(gasUsed);
            }
            if (gasCost) {
                updates.push('gas_cost = ?');
                params.push(gasCost);
            }
            if (status === 'confirmed') {
                updates.push('confirmed_at = CURRENT_TIMESTAMP');
            }

            params.push(userOpHash);

            await this.db.run(
                \`UPDATE user_operations SET \${updates.join(', ')} WHERE user_op_hash = ?\`,
                params
            );
            return true;
        } catch (error) {
            console.error('Error updating UserOperation:', error);
            return false;
        }
    }

    async getTotalUserOps(): Promise<number> {
        if (!this.db) return 0;
        try {
            const result = await this.db.get('SELECT COUNT(*) as count FROM user_operations');
            return result?.count || 0;
        } catch (error) {
            console.error('Error getting total UserOps:', error);
            return 0;
        }
    }

    async getSuccessfulOpsCount(): Promise<number> {
        if (!this.db) return 0;
        try {
            const result = await this.db.get(
                'SELECT COUNT(*) as count FROM user_operations WHERE status = ?',
                ['confirmed']
            );
            return result?.count || 0;
        } catch (error) {
            console.error('Error getting successful UserOps:', error);
            return 0;
        }
    }

    async saveBundle(bundleHash: string, txHash: string, userOpHashes: string[]): Promise<number> {
        if (!this.db) throw new Error('Database not initialized');
        
        try {
            const result = await this.db.run(
                'INSERT INTO bundles (bundle_hash, tx_hash) VALUES (?, ?)',
                [bundleHash, txHash]
            );
            return result.lastID || 0;
        } catch (error) {
            console.error('Error saving bundle:', error);
            throw error;
        }
    }

    async updateBundleStatus(bundleHash: string, status: string, blockNumber?: number, gasUsed?: string, errorMessage?: string): Promise<boolean> {
        if (!this.db) throw new Error('Database not initialized');
        
        try {
            const updates: string[] = ['status = ?'];
            const params: any[] = [status];

            if (blockNumber) {
                updates.push('block_number = ?');
                params.push(blockNumber);
            }
            if (gasUsed) {
                updates.push('gas_used = ?');
                params.push(gasUsed);
            }
            if (errorMessage) {
                updates.push('error_message = ?');
                params.push(errorMessage);
            }
            if (status === 'confirmed') {
                updates.push('confirmed_at = CURRENT_TIMESTAMP');
            }

            params.push(bundleHash);

            await this.db.run(
                \`UPDATE bundles SET \${updates.join(', ')} WHERE bundle_hash = ?\`,
                params
            );
            return true;
        } catch (error) {
            console.error('Error updating bundle:', error);
            return false;
        }
    }

    async close(): Promise<void> {
        if (this.db) {
            await this.db.close();
        }
    }
}
BASICDB
fi

# 4. Fix the missing methods issue in debug files
echo "4. Fixing debug methods..."
cat > src/rpc/methods/debug/debug_bundler_getStats.ts << 'DEBUGSTATS'
import { RPCServer } from '../../RPCServer';

export async function handleDebugBundlerGetStats(
  server: RPCServer,
  params: any[]
): Promise<any> {
  try {
    // Get all managers from server
    const mempool = server.getMempoolManager();
    const executor = server.getBundleExecutor();
    const db = server.getDatabaseManager();
    
    // Get stats from each component
    const mempoolStats = mempool ? {
      totalPending: mempool.getPendingCount?.(),
      allOps: mempool.getAll?.()?.length || 0
    } : { totalPending: 0, allOps: 0 };

    const executorStats = executor ? {
      lastBundleTime: executor.getLastBundleTime?.(),
      totalBundles: executor.getTotalBundles?.(),
      successRate: executor.getSuccessRate?.(),
      bundlingMode: executor.getBundlingMode?.()
    } : { lastBundleTime: 0, totalBundles: 0, successRate: 0, bundlingMode: 'manual' };

    // Try to get database stats
    let dbStats = { totalUserOps: 0, successfulOps: 0 };
    if (db) {
      try {
        dbStats = {
          totalUserOps: await (db as any).getTotalUserOps?.() || 0,
          successfulOps: await (db as any).getSuccessfulOpsCount?.() || 0
        };
      } catch (dbError) {
        console.log('Could not get database stats:', dbError);
      }
    }

    const stats = {
      timestamp: new Date().toISOString(),
      
      // Mempool stats
      mempool: mempoolStats,
      
      // Bundle executor stats
      executor: executorStats,
      
      // Database stats
      database: dbStats,
      
      // Server stats
      server: {
        uptime: process.uptime(),
        memory: {
          rss: Math.round(process.memoryUsage().rss / 1024 / 1024) + 'MB',
          heapTotal: Math.round(process.memoryUsage().heapTotal / 1024 / 1024) + 'MB',
          heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024) + 'MB'
        },
        rpcMethods: server.getSupportedMethods?.() || []
      }
    };
    
    return stats;
  } catch (error: any) {
    console.error('Error getting stats:', error);
    return {
      error: error.message,
      timestamp: new Date().toISOString()
    };
  }
}
DEBUGSTATS

# 5. Create a proper start script
echo "5. Creating proper start script..."
cat > start.js << 'STARTER'
const { RPCServer } = require('./dist/rpc/RPCServer');
const { MempoolManager } = require('./dist/mempool/MempoolManager');
const { DatabaseManager } = require('./dist/database/DatabaseManager');
const { UserOperationValidator } = require('./dist/validation/UserOperationValidator');
const { BundleExecutor } = require('./dist/executor/BundleExecutor');
const { BlockchainService } = require('./dist/blockchain/BlockchainService');
const { MetricsCollector } = require('./dist/monitoring/MetricsCollector');

// Configuration
const config = {
    port: 4337,
    rpcUrl: process.env.SONIC_RPC_URL || 'https://rpc.testnet.soniclabs.com',
    entryPoint: '0xD8d429fe93230Ac840C1eE3ddE76F15C6A265538',
    privateKey: process.env.BUNDLER_PRIVATE_KEY,
    chainId: 14601
};

async function startBundler() {
    console.log('🚀 Starting Sonic Bundler...');
    
    try {
        // Validate config
        if (!config.privateKey) {
            console.error('❌ ERROR: BUNDLER_PRIVATE_KEY environment variable is required!');
            console.error('   Run: export BUNDLER_PRIVATE_KEY="your_private_key_here"');
            console.error('   The bundler needs a funded wallet to pay for gas.');
            process.exit(1);
        }

        console.log('1. 📁 Initializing database...');
        const dbManager = new DatabaseManager('./bundler.db');
        await dbManager.initialize();
        
        console.log('2. ⛓️ Initializing blockchain service...');
        const blockchainService = new BlockchainService(
            config.rpcUrl,
            config.entryPoint,
            config.privateKey
        );
        
        console.log('3. 📦 Initializing mempool manager...');
        const mempoolManager = new MempoolManager(dbManager);
        
        console.log('4. 🔍 Initializing validator...');
        const validator = new UserOperationValidator(blockchainService, config.entryPoint);
        
        console.log('5. 📊 Initializing metrics collector...');
        const metricsCollector = new MetricsCollector();
        
        console.log('6. 💰 Getting bundler address...');
        const bundlerAddress = await blockchainService.getBundlerAddress();
        console.log(`   ✅ Bundler address: ${bundlerAddress}`);
        
        console.log('7. ⚡ Initializing bundle executor...');
        const bundleExecutor = new BundleExecutor(
            blockchainService,
            dbManager,
            mempoolManager,
            bundlerAddress
        );
        
        console.log('8. 📡 Initializing RPC server...');
        const rpcServer = new RPCServer(
            config.port,
            validator,
            mempoolManager,
            dbManager,
            config.entryPoint,
            bundleExecutor
        );
        
        // Start services
        console.log('9. 🚀 Starting RPC server...');
        rpcServer.start();
        
        console.log('10. 📈 Starting metrics server...');
        metricsCollector.startMetricsServer(9091);
        
        console.log('11. ⚙️ Setting bundling mode...');
        bundleExecutor.setBundlingMode('manual'); // Start with manual
        
        console.log('\n' + '='.repeat(60));
        console.log('✅ SONIC BUNDLER STARTED SUCCESSFULLY!');
        console.log('='.repeat(60));
        console.log(`📡 RPC Server: http://localhost:${config.port}`);
        console.log(`📊 Metrics: http://localhost:9091/metrics`);
        console.log(`🏥 Health: http://localhost:${config.port}/health`);
        console.log(`🔗 Chain ID: ${config.chainId}`);
        console.log(`🎯 Entry Point: ${config.entryPoint}`);
        console.log(`💰 Bundler Address: ${bundlerAddress}`);
        console.log('\n🔧 Debug Endpoints:');
        console.log('  • debug_bundler_dumpMempool');
        console.log('  • debug_bundler_sendBundleNow');
        console.log('  • debug_bundler_getStats');
        console.log('  • debug_bundler_setBundlingMode');
        console.log('\n⚠️ IMPORTANT: Fund your bundler with SONIC tokens!');
        console.log('   Address:', bundlerAddress);
        console.log('='.repeat(60));
        
    } catch (error) {
        console.error('\n❌ FAILED TO START BUNDLER:', error.message);
        if (error.stack) {
            console.error('Stack trace:', error.stack);
        }
        process.exit(1);
    }
}

// Handle graceful shutdown
process.on('SIGINT', () => {
    console.log('\n🛑 Shutting down bundler...');
    process.exit(0);
});

process.on('SIGTERM', () => {
    console.log('\n🛑 Shutting down bundler...');
    process.exit(0);
});

// Start the bundler
startBundler();
STARTER

echo "✅ All fixes applied!"
echo ""
echo "🚀 NEXT STEPS:"
echo "1. Set your private key:"
echo "   export BUNDLER_PRIVATE_KEY=\"0xYourPrivateKeyHere\""
echo ""
echo "2. Rebuild the project:"
echo "   npm run rebuild"
echo ""
echo "3. Start the bundler:"
echo "   node start.js"
echo ""
echo "4. Test with debug script:"
echo "   node sonic.js"
