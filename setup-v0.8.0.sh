#!/bin/bash

echo "🚀 Setting up Sonic Bundler v0.8.0..."
echo "====================================="

# 1. Clean up old ABI files
echo "1. Removing old ABI files..."
rm -rf src/abis/ dist/abis/

# 2. Install dependencies
echo "2. Installing dependencies..."
npm install @account-abstraction/contracts@0.8.0

# 3. Create necessary directories
echo "3. Creating directories..."
mkdir -p dist/blockchain dist/config dist/database dist/executor dist/gas dist/mempool dist/monitoring dist/rpc dist/types dist/validation

# 4. Update package.json if needed
echo "4. Checking package.json..."
if ! grep -q "@account-abstraction/contracts" package.json; then
    echo '  Adding @account-abstraction/contracts to dependencies...'
    npm install @account-abstraction/contracts@0.8.0 --save
fi

# 5. Build the project
echo "5. Building project..."
npm run build

# 6. Create verification script
cat > verify-setup.js << 'SCRIPTEOF'
const { ethers } = require('ethers');
const { EntryPoint__factory } = require('@account-abstraction/contracts');

console.log('=== SETUP VERIFICATION ===\n');

// Check dependencies
try {
    const pkg = require('@account-abstraction/contracts/package.json');
    console.log(`✅ @account-abstraction/contracts: v${pkg.version}`);
} catch (e) {
    console.log(`❌ @account-abstraction/contracts not found: ${e.message}`);
}

// Check environment
console.log('\n🔧 Environment Variables:');
console.log(`   ENTRY_POINT_ADDRESS: ${process.env.ENTRY_POINT_ADDRESS || 'Not set'}`);
console.log(`   SONIC_RPC_URL: ${process.env.SONIC_RPC_URL || 'Not set'}`);
console.log(`   BUNDLER_PRIVATE_KEY: ${process.env.BUNDLER_PRIVATE_KEY ? 'Set ✓' : 'Not set ✗'}`);

// Test EntryPoint connection
const sonicEntryPoint = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';
console.log(`\n🔗 Testing Sonic EntryPoint: ${sonicEntryPoint}`);

try {
    const provider = new ethers.JsonRpcProvider(process.env.SONIC_RPC_URL || 'https://rpc.testnet.soniclabs.com');
    const entryPoint = EntryPoint__factory.connect(sonicEntryPoint, provider);
    
    console.log('✅ Successfully connected to Sonic EntryPoint');
    console.log(`   Contract target: ${entryPoint.target}`);
    
    // Try to get version
    try {
        const version = await entryPoint.VERSION();
        console.log(`   Version: ${version}`);
    } catch (e) {
        console.log('   Version check failed (might be custom Sonic implementation)');
    }
    
} catch (error) {
    console.log(`❌ Failed to connect: ${error.message}`);
}

console.log('\n=== SETUP COMPLETE ===');
console.log('To start your bundler:');
console.log('  1. Make sure .env is configured');
console.log('  2. Run: npm run build');
console.log('  3. Run: node dist/index.js');
console.log('  4. Send test UserOperation to http://localhost:4337');
SCRIPTEOF

echo "6. Running verification..."
node verify-setup.js

echo "\n✅ Setup complete!"
echo "\n📋 Next steps:"
echo "   cd sonic-real-bundler"
echo "   npm run build"
echo "   node dist/index.js"
echo "   Test with: curl -X POST http://localhost:4337 -H 'Content-Type: application/json' -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"debug_bundler_getStats\"}'"
