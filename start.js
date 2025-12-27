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
