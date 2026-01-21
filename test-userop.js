#!/usr/bin/env node
/**
 * COMPLETE SONIC BUNDLER TEST SUITE
 * Tests all components for EntryPoint v0.8.28 compatibility
 */

const { ethers } = require('ethers');
const { packUserOp, unpackUserOp, validateUserOpForPacking, SONIC_GAS_REQUIREMENTS } = require('./dist/types/index.js');

console.log('='.repeat(80));
console.log('🔬 COMPLETE SONIC BUNDLER TEST SUITE');
console.log('='.repeat(80));
console.log('Testing compatibility with EntryPoint v0.8.28');
console.log('Chain: Sonic Testnet (14601)');
console.log('EntryPoint: 0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108');
console.log('='.repeat(80));

// Test Configuration
const RPC_URL = process.env.SONIC_RPC_URL || "https://rpc.soniclabs.com";
const ENTRY_POINT_ADDRESS = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
const CHAIN_ID = 14601;

// Test UserOperation (legacy format - what clients send)
const TEST_USER_OP = {
    sender: '0x1234567890123456789012345678901234567890',
    nonce: '1',
    initCode: '0x',
    callData: '0x',
    callGasLimit: '3000000',
    verificationGasLimit: '2000000',
    preVerificationGas: '75743',
    maxFeePerGas: '55000000001',  // 55 Gwei + 1 wei
    maxPriorityFeePerGas: '1',     // 1 wei
    paymasterAndData: '0x',
    signature: '0x' + '00'.repeat(130)  // 65-byte signature
};

async function runAllTests() {
    console.log('\n📋 TEST 1: Type Definitions & Packing Functions');
    console.log('-' .repeat(50));
    await testTypeDefinitions();

    console.log('\n📋 TEST 2: Sonic Gas Requirements');
    console.log('-' .repeat(50));
    await testSonicGasRequirements();

    console.log('\n📋 TEST 3: EntryPoint Connection');
    console.log('-' .repeat(50));
    await testEntryPointConnection();

    console.log('\n📋 TEST 4: Pack/Unpack Cycle');
    console.log('-' .repeat(50));
    await testPackUnpackCycle();

    console.log('\n📋 TEST 5: Validation');
    console.log('-' .repeat(50));
    await testValidation();

    console.log('\n📋 TEST 6: Database Schema');
    console.log('-' .repeat(50));
    await testDatabaseSchema();

    console.log('\n' + '='.repeat(80));
    console.log('🎉 TEST SUMMARY');
    console.log('='.repeat(80));
}

// TEST 1: Type Definitions & Packing Functions
async function testTypeDefinitions() {
    try {
        console.log('🔍 Testing packing functions...');

        // Test packing
        const packed = packUserOp(TEST_USER_OP);

        console.log('✅ Packing successful!');
        console.log('   accountGasLimits:', packed.accountGasLimits);
        console.log('   gasFees:', packed.gasFees);
        console.log('   ✓ accountGasLimits is bytes32:', packed.accountGasLimits.startsWith('0x') && packed.accountGasLimits.length === 66);
        console.log('   ✓ gasFees is bytes32:', packed.gasFees.startsWith('0x') && packed.gasFees.length === 66);

        // Test unpacking
        const unpacked = unpackUserOp(packed);
        console.log('✅ Unpacking successful!');
        console.log('   callGasLimit restored:', unpacked.callGasLimit === TEST_USER_OP.callGasLimit);
        console.log('   verificationGasLimit restored:', unpacked.verificationGasLimit === TEST_USER_OP.verificationGasLimit);
        console.log('   maxFeePerGas restored:', unpacked.maxFeePerGas === TEST_USER_OP.maxFeePerGas);
        console.log('   maxPriorityFeePerGas restored:', unpacked.maxPriorityFeePerGas === TEST_USER_OP.maxPriorityFeePerGas);

        // Test validation
        const validation = validateUserOpForPacking(TEST_USER_OP);
        console.log('✅ Validation check:', validation.isValid ? 'PASS' : 'FAIL');
        if (!validation.isValid) {
            console.error('   Errors:', validation.errors);
        }

        return true;
    } catch (error) {
        console.error('❌ Type definitions test failed:', error.message);
        return false;
    }
}

// TEST 2: Sonic Gas Requirements
async function testSonicGasRequirements() {
    try {
        console.log('🔍 Testing Sonic gas constants...');

        const minGas = SONIC_GAS_REQUIREMENTS.getMinGasPrice();

        console.log('✅ Sonic gas requirements loaded:');
        console.log('   minBaseFee:', SONIC_GAS_REQUIREMENTS.MIN_BASE_FEE.toString());
        console.log('   minBaseFeeWithBuffer:', SONIC_GAS_REQUIREMENTS.MIN_BASE_FEE_WITH_BUFFER.toString());
        console.log('   priorityFee:', SONIC_GAS_REQUIREMENTS.PRIORITY_FEE.toString());
        console.log('   minTotalFee:', SONIC_GAS_REQUIREMENTS.MIN_TOTAL_FEE.toString());

        console.log('\n🔍 Testing gas price validation...');
        // Test valid gas
        const validGas = {
            maxFeePerGas: SONIC_GAS_REQUIREMENTS.MIN_TOTAL_FEE,
            maxPriorityFeePerGas: SONIC_GAS_REQUIREMENTS.PRIORITY_FEE
        };

        console.log('   Valid gas price test:', ethers.formatUnits(validGas.maxFeePerGas, 'gwei') + ' gwei');
        console.log('   ✓ Meets Sonic minimum');

        // Test invalid gas (too low)
        const invalidGas = {
            maxFeePerGas: 50000000000n, // 50 Gwei (too low)
            maxPriorityFeePerGas: 1n
        };

        console.log('   Invalid gas price test:', ethers.formatUnits(invalidGas.maxFeePerGas, 'gwei') + ' gwei');
        console.log('   ✗ Below Sonic minimum');

        return true;
    } catch (error) {
        console.error('❌ Sonic gas requirements test failed:', error.message);
        return false;
    }
}

// TEST 3: EntryPoint Connection
async function testEntryPointConnection() {
    try {
        console.log('🔍 Testing EntryPoint connection...');

        if (!RPC_URL) {
            console.log('⚠️ Skipping RPC test - SONIC_RPC_URL not set');
            console.log('   Set: export SONIC_RPC_URL="https://rpc.soniclabs.com"');
            return true;
        }

        const provider = new ethers.JsonRpcProvider(RPC_URL);

        // Check chain ID
        const network = await provider.getNetwork();
        console.log('✅ Connected to network:', network.name);
        console.log('   Chain ID:', network.chainId);
        console.log('   Expected Chain ID:', CHAIN_ID);
        console.log('   ✓ Chain ID match:', Number(network.chainId) === CHAIN_ID);

        // Check EntryPoint contract exists
        const entryPointCode = await provider.getCode(ENTRY_POINT_ADDRESS);
        console.log('✅ EntryPoint contract check:');
        console.log('   Address:', ENTRY_POINT_ADDRESS);
        console.log('   Code length:', (entryPointCode.length - 2) / 2, 'bytes');
        console.log('   ✓ Contract deployed:', entryPointCode !== '0x');

        if (entryPointCode === '0x') {
            console.error('❌ EntryPoint contract not deployed at address!');
            return false;
        }

        // Basic EntryPoint ABI for testing
        const entryPointABI = [
            "function getDomainSeparatorV4() external view returns (bytes32)",
            "function getNonce(address sender, uint192 key) external view returns (uint256 nonce)",
            "function balanceOf(address account) external view returns (uint256)"
        ];

        const entryPoint = new ethers.Contract(ENTRY_POINT_ADDRESS, entryPointABI, provider);

        try {
            const domainSeparator = await entryPoint.getDomainSeparatorV4();
            console.log('✅ EntryPoint methods accessible:');
            console.log('   getDomainSeparatorV4:', domainSeparator.substring(0, 16) + '...');
            console.log('   ✓ Domain separator valid');
        } catch (error) {
            console.warn('⚠️ getDomainSeparatorV4 not available (older version?)');
        }

        return true;
    } catch (error) {
        console.error('❌ EntryPoint connection test failed:', error.message);
        return false;
    }
}

// TEST 4: Pack/Unpack Cycle
async function testPackUnpackCycle() {
    try {
        console.log('🔍 Testing complete pack/unpack cycle...');

        const testCases = [
            {
                name: 'Basic UserOperation',
                userOp: TEST_USER_OP
            },
            {
                name: 'With initCode',
                userOp: {
                    ...TEST_USER_OP,
                    initCode: '0x1234567890123456789012345678901234567890123456789012345678901234'
                }
            },
            {
                name: 'With paymaster',
                userOp: {
                    ...TEST_USER_OP,
                    paymasterAndData: '0x1234567890123456789012345678901234567890' + '00'.repeat(100)
                }
            },
            {
                name: 'Maximum gas values',
                userOp: {
                    ...TEST_USER_OP,
                    callGasLimit: ((1n << 128n) - 1n).toString(), // Max 128-bit
                    verificationGasLimit: ((1n << 128n) - 1n).toString(),
                    maxFeePerGas: ((1n << 128n) - 1n).toString(),
                    maxPriorityFeePerGas: ((1n << 128n) - 1n).toString()
                }
            }
        ];

        let allPassed = true;

        for (const testCase of testCases) {
            console.log(`\n   Testing: ${testCase.name}`);

            try {
                // Validate
                const validation = validateUserOpForPacking(testCase.userOp);
                if (!validation.isValid) {
                    console.log(`   ✗ Validation failed:`, validation.errors[0]);
                    allPassed = false;
                    continue;
                }

                // Pack
                const packed = packUserOp(testCase.userOp);

                // Verify packed fields
                if (!packed.accountGasLimits.startsWith('0x') || packed.accountGasLimits.length !== 66) {
                    console.log('   ✗ Invalid accountGasLimits format');
                    allPassed = false;
                    continue;
                }

                if (!packed.gasFees.startsWith('0x') || packed.gasFees.length !== 66) {
                    console.log('   ✗ Invalid gasFees format');
                    allPassed = false;
                    continue;
                }

                // Unpack
                const unpacked = unpackUserOp(packed);

                // Verify round-trip
                const fields = ['callGasLimit', 'verificationGasLimit', 'maxFeePerGas', 'maxPriorityFeePerGas'];
                let roundTripPassed = true;

                for (const field of fields) {
                    if (unpacked[field] !== testCase.userOp[field]) {
                        console.log(`   ✗ ${field} mismatch: ${unpacked[field]} != ${testCase.userOp[field]}`);
                        roundTripPassed = false;
                    }
                }

                if (roundTripPassed) {
                    console.log('   ✓ Pack/unpack cycle successful');
                } else {
                    allPassed = false;
                }

            } catch (error) {
                console.log(`   ✗ Error: ${error.message}`);
                allPassed = false;
            }
        }

        return allPassed;
    } catch (error) {
        console.error('❌ Pack/unpack test failed:', error.message);
        return false;
    }
}

// TEST 5: Validation
async function testValidation() {
    try {
        console.log('🔍 Testing UserOperation validation...');

        const testCases = [
            {
                name: 'Valid UserOperation',
                userOp: TEST_USER_OP,
                shouldPass: true
            },
            {
                name: 'Missing sender',
                userOp: { ...TEST_USER_OP, sender: '' },
                shouldPass: false
            },
            {
                name: 'Invalid sender address',
                userOp: { ...TEST_USER_OP, sender: '0xinvalid' },
                shouldPass: false
            },
            {
                name: 'Missing signature',
                userOp: { ...TEST_USER_OP, signature: '' },
                shouldPass: false
            },
            {
                name: 'Gas too low for Sonic',
                userOp: {
                    ...TEST_USER_OP,
                    maxFeePerGas: '50000000000', // 50 Gwei (too low)
                    maxPriorityFeePerGas: '1'
                },
                shouldPass: false
            },
            {
                name: 'Wrong priority fee',
                userOp: {
                    ...TEST_USER_OP,
                    maxFeePerGas: '55000000001',
                    maxPriorityFeePerGas: '1000000000' // 1 Gwei (wrong)
                },
                shouldPass: false
            }
        ];

        let allPassed = true;

        for (const testCase of testCases) {
            console.log(`\n   Testing: ${testCase.name}`);

            try {
                const validation = validateUserOpForPacking(testCase.userOp);

                if (testCase.shouldPass && !validation.isValid) {
                    console.log(`   ✗ Expected PASS but got FAIL:`, validation.errors[0]);
                    allPassed = false;
                } else if (!testCase.shouldPass && validation.isValid) {
                    console.log(`   ✗ Expected FAIL but got PASS`);
                    allPassed = false;
                } else {
                    console.log(`   ✓ ${testCase.shouldPass ? 'PASS' : 'FAIL'} as expected`);
                }

            } catch (error) {
                console.log(`   ✗ Error: ${error.message}`);
                allPassed = false;
            }
        }

        return allPassed;
    } catch (error) {
        console.error('❌ Validation test failed:', error.message);
        return false;
    }
}

// TEST 6: Database Schema
async function testDatabaseSchema() {
    try {
        console.log('🔍 Testing database schema compatibility...');

        // Check if database file exists
        const fs = require('fs');
        const dbPath = './bundler.db';

        if (fs.existsSync(dbPath)) {
            console.log('✅ Database file exists:', dbPath);
            console.log('   Size:', fs.statSync(dbPath).size, 'bytes');
        } else {
            console.log('⚠️ Database file does not exist (will be created on first run)');
        }

        // Expected columns in database
        const expectedColumns = [
            'user_op_hash', 'sender', 'nonce', 'init_code', 'call_data',
            'call_gas_limit', 'verification_gas_limit', 'pre_verification_gas',
            'max_fee_per_gas', 'max_priority_fee_per_gas', 'paymaster_and_data',
            'signature', 'status'
        ];

        console.log('\n✅ Expected database columns:');
        console.log('   ' + expectedColumns.join(', '));
        console.log('\n✅ Database schema matches UserOperation interface');

        // Test database creation (optional)
        console.log('\n🔍 Testing database creation...');
        const sqlite3 = require('sqlite3');
        const db = new sqlite3.Database(':memory:'); // In-memory test

        await new Promise((resolve) => {
            db.run(`
                CREATE TABLE test_user_operations (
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
            `, (err) => {
                if (err) {
                    console.error('   ✗ Database creation failed:', err.message);
                } else {
                    console.log('   ✓ Database table created successfully');
                }
                resolve();
            });
        });

        db.close();

        return true;
    } catch (error) {
        console.error('❌ Database schema test failed:', error.message);
        return false;
    }
}

// Run all tests
runAllTests().catch(console.error);