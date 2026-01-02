import { ethers } from 'ethers';
import 'dotenv/config';
import { BlockchainService } from './blockchain/BlockchainService';
import { DatabaseManager } from './database/DatabaseManager';
import { UserOperationValidator } from './validation/UserOperationValidator';
import { MempoolManager } from './mempool/MempoolManager';
import { BundleExecutor } from './executor/BundleExecutor';
import { RPCServer } from './rpc/RPCServer';
import { MetricsCollector } from './monitoring/MetricsCollector';
import { sonicGas } from './gas/SonicGasCalculator'; // ✅ Already imported
import { ChainManager } from './config/chains'; // 🔥 ADD THIS

// Configuration from environment variables
const RPC_URL = process.env.SONIC_RPC_URL;
const ENTRY_POINT_ADDRESS = process.env.ENTRY_POINT_ADDRESS;
const PRIVATE_KEY = process.env.BUNDLER_PRIVATE_KEY;
const BENEFICIARY = process.env.BENEFICIARY;
const PORT = parseInt(process.env.PORT || '4337');
const BUNDLE_INTERVAL_MS = parseInt(process.env.BUNDLE_INTERVAL_MS || '15000');
const DATABASE_PATH = process.env.DATABASE_PATH || './bundler.db';
const METRICS_PORT = parseInt(process.env.PROMETHEUS_PORT || '9091');

// Validate configuration
if (!PRIVATE_KEY) {
    console.error('❌ ERROR: BUNDLER_PRIVATE_KEY environment variable is required');
    console.error('   The bundler needs a private key to submit transactions');
    console.error('   Generate one with: openssl rand -hex 32');
    process.exit(1);
}

if (!ENTRY_POINT_ADDRESS || !ENTRY_POINT_ADDRESS.startsWith('0x')) {
    console.error('❌ ERROR: Invalid ENTRY_POINT_ADDRESS');
    process.exit(1);
}

if (!RPC_URL) {
    console.error('❌ ERROR: SONIC_RPC_URL environment variable is required');
    process.exit(1);
}

if (!BENEFICIARY || !ethers.isAddress(BENEFICIARY)) {
    console.error('❌ ERROR: Invalid BENEFICIARY address in environment variables');
    process.exit(1);
}

async function main() {
    console.log('🚀 Starting Sonic Bundler - Real Implementation');
    console.log('===============================================');
    console.log(`⛓️  Network: Sonic Testnet`);
    console.log(`📡 RPC URL: ${RPC_URL}`);
    console.log(`🔗 EntryPoint: ${ENTRY_POINT_ADDRESS}`);
    console.log(`👛 Beneficiary: ${BENEFICIARY}`);
    console.log(`🌐 Port: ${PORT}`);
    console.log(`⏱️  Bundle Interval: ${BUNDLE_INTERVAL_MS}ms`);
    console.log(`💾 Database: ${DATABASE_PATH}`);
    console.log(`📊 Metrics Port: ${METRICS_PORT}`);
    console.log('');
    
    // 🔥 NEW: Initialize Sonic gas system
    console.log('🔥 Initializing Sonic Gas System...');
    const chainManager = ChainManager.getInstance();
    const sonicChain = chainManager.getSonicTestnet();
    
    const sonicConfig = sonicGas.getConfig();
    console.log('✅ Sonic Gas Configuration Loaded:');
    console.log(`   - Min Base Fee: ${sonicGas.formatGasForLogging(BigInt(sonicConfig.minBaseFeeWithBuffer))}`);
    console.log(`   - Priority Fee: ${sonicConfig.priorityFee} wei`);
    console.log(`   - Max Bundle Gas: ${sonicConfig.regularOpGas.maxBundleGas}`);
    console.log(`   - Deployment Gas: ${sonicConfig.deploymentGas.totalEstimate}`);
    console.log('');
    
    // 🔥 NEW: Validate Sonic chain configuration
    console.log('🔍 Validating Sonic chain configuration...');
    const chainValidation = chainManager.validateChainGasPrice(
        14601,
        BigInt(sonicConfig.minBaseFeeWithBuffer) + 1n, // Add 1 wei
        1n // 1 wei priority
    );
    
    if (!chainValidation.isValid) {
        console.error('❌ Sonic chain configuration invalid:', chainValidation.errors);
        process.exit(1);
    }
    console.log('✅ Sonic chain configuration valid');

    try {
        // Initialize services
        console.log('🔄 Initializing services...');

        const blockchainService = new BlockchainService(
            RPC_URL!,
            ENTRY_POINT_ADDRESS!,
            PRIVATE_KEY!
        );

        const databaseManager = new DatabaseManager(DATABASE_PATH);

        const mempoolManager = new MempoolManager(databaseManager);

        const validator = new UserOperationValidator(
            blockchainService,
            ENTRY_POINT_ADDRESS!
        );

        const bundleExecutor = new BundleExecutor(
            blockchainService,
            databaseManager,
            mempoolManager,
            BENEFICIARY!
        );

        const metricsCollector = new MetricsCollector();

        // Get bundler address from private key
        const bundlerAddress = await blockchainService.getBundlerAddress();
        console.log(`💰 Bundler address: ${bundlerAddress}`);

        // 🔥 NEW: Test Sonic gas price
        console.log('🔥 Testing Sonic gas price...');
        try {
            const testGasPrice = await blockchainService.getSonicGasPrice();
            console.log(`✅ Sonic Gas Price: ${sonicGas.formatGasForLogging(BigInt(testGasPrice.maxFeePerGas))}`);
            console.log(`   Priority Fee: ${testGasPrice.maxPriorityFeePerGas} wei`);
            
            // Validate it meets Sonic requirements
            const validation = sonicGas.validateSonicGasPrice(
                BigInt(testGasPrice.maxFeePerGas),
                BigInt(testGasPrice.maxPriorityFeePerGas)
            );
            
            if (validation.isValid) {
                console.log('✅ Gas price meets Sonic requirements');
            } else {
                console.warn('⚠️ Gas price does not meet Sonic requirements:', validation.errors);
            }
        } catch (error) {
            console.warn('⚠️ Could not test gas price:', error);
            console.log('🔄 Using fallback Sonic gas price');
            const fallbackGas = sonicGas.getFallbackGasPrice();
            console.log(`   Fallback: ${sonicGas.formatGasForLogging(BigInt(fallbackGas.maxFeePerGas))}`);
        }

        const rpcServer = new RPCServer(
            PORT,
            validator,
            mempoolManager,
            databaseManager,
            ENTRY_POINT_ADDRESS!,
            bundleExecutor
        );

        // Start services
        console.log('🟢 Starting RPC server...');
        rpcServer.start();

        console.log('🟢 Starting auto-bundling...');
        bundleExecutor.startAutoExecution(BUNDLE_INTERVAL_MS);

        console.log('🟢 Starting metrics server...');
        metricsCollector.startMetricsServer(METRICS_PORT);

        console.log('\n' + '='.repeat(60));
        console.log('✅ SONIC BUNDLER STARTED SUCCESSFULLY!');
        console.log('='.repeat(60));
        console.log(`📡 RPC Server: http://localhost:${PORT}`);
        console.log(`📊 Metrics: http://localhost:${METRICS_PORT}/metrics`);
        console.log(`🏥 Health: http://localhost:${PORT}/health`);
        console.log(`🔥 Gas Price: http://localhost:${PORT}/gas-price`);
        console.log(`🔗 Chain ID: ${process.env.SONIC_CHAIN_ID || '14601'}`);
        console.log(`🎯 Entry Point: ${ENTRY_POINT_ADDRESS}`);
        console.log(`💰 Bundler Address: ${bundlerAddress}`);
        
        // 🔥 NEW: Show Sonic gas requirements prominently
        console.log('\n🔥 CRITICAL: SONIC GAS REQUIREMENTS');
        console.log('   ' + '═'.repeat(50));
        const minGas = sonicGas.getFallbackGasPrice();
        console.log(`   Minimum gas price: ${sonicGas.formatGasForLogging(BigInt(minGas.maxFeePerGas))}`);
        console.log(`   Priority fee must be: ${minGas.maxPriorityFeePerGas} wei (NOT gwei!)`);
        console.log(`   Base fee minimum: ${sonicGas.formatGasForLogging(BigInt(sonicConfig.minBaseFeeWithBuffer))}`);
        console.log(`   Type: EIP-1559 (Type 2 transactions)`);
        console.log(`   Buffer: 10% over 50 Gwei minimum`);
        console.log('   ' + '═'.repeat(50));
        console.log('   ⚠️ UserOperations with lower gas prices will be REJECTED');
        
        console.log('\n🔧 Debug Endpoints:');
        console.log('  • debug_bundler_dumpMempool');
        console.log('  • debug_bundler_sendBundleNow');
        console.log('  • debug_bundler_getStats');
        console.log('  • debug_bundler_setBundlingMode');
        console.log('\n⚠️ IMPORTANT: Fund your bundler with SONIC tokens!');
        console.log('   Address:', bundlerAddress);
        console.log('   Minimum recommended balance: 10 SONIC');
        console.log('   Gas price must be ≥ 55 gwei for all transactions');
        console.log('='.repeat(60));

        // Handle graceful shutdown
        process.on('SIGINT', async () => {
            console.log('\n🛑 Received SIGINT - Shutting down gracefully...');
            bundleExecutor.stopAutoExecution();
            console.log('✅ Bundler stopped');
            process.exit(0);
        });

        process.on('SIGTERM', async () => {
            console.log('\n🛑 Received SIGTERM - Shutting down gracefully...');
            bundleExecutor.stopAutoExecution();
            console.log('✅ Bundler stopped');
            process.exit(0);
        });

    } catch (error: any) {
        console.error('❌ Failed to start bundler:', error);
        process.exit(1);
    }
}

main().catch(console.error);
