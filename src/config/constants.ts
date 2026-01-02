// Default configuration constants
export const DEFAULT_CONFIG = {
    PORT: 4337,
    BUNDLE_INTERVAL_MS: 15000,
    DATABASE_PATH: './bundler.db',
    METRICS_PORT: 9091,
    MAX_BUNDLE_GAS: 30000000, // 🔥 CHANGED from 10M to 30M for Sonic
    MAX_OPS_PER_BUNDLE: 10,
    MEMPOOL_MAX_SIZE: 10000,
    CLEANUP_INTERVAL_MS: 60000,
    MAX_MEMPOOL_AGE_MS: 3600000
};

// 🔥 SONIC TESTNET SPECIFIC CONSTANTS
export const SONIC_CONSTANTS = {
    // Network
    CHAIN_ID: 14601,
    RPC_URL: 'https://rpc.testnet.soniclabs.com',
    EXPLORER_URL: 'https://testnet.sonicscan.org',
    FAUCET_URL: 'https://testnet.sonicscan.org/faucet',
    
    // Entry Point
    ENTRY_POINT: '0xD8d429fe93230Ac840C1eE3ddE76F15C6A265538',
    
    // 🔥 SONIC GAS REQUIREMENTS (Non-negotiable)
    GAS_REQUIREMENTS: {
        // Base fee: Minimum 50 Gwei + 10% buffer = 55 Gwei minimum
        MIN_BASE_FEE: 50000000000n,           // 50 Gwei in wei
        BASE_FEE_BUFFER_PERCENT: 10,         // 10% buffer
        BASE_FEE_BUFFER_MULTIPLIER: 1.1,     // 1.1x (10% buffer)
        MIN_BASE_FEE_WITH_BUFFER: 55000000000n, // 55 Gwei minimum
        
        // Priority fee: 1 wei (NOT gwei!)
        PRIORITY_FEE: 1n,                    // 1 wei
        
        // Transaction type
        TYPE: 2,                             // EIP-1559 (Type 2)
        
        // RPC method requirement
        REQUIRED_RPC_METHOD: 'eth_feeHistory', // Must use this for gas prices
        FEE_HISTORY_BLOCKS: 1,
        FEE_HISTORY_PERCENTILE: 50
    },
    
    // 🔥 SONIC GAS LIMITS (Higher than Ethereum defaults)
    GAS_LIMITS: {
        // Bundle limits
        MAX_BUNDLE_GAS: 30000000,            // 30M gas per bundle
        MAX_OPS_PER_BUNDLE: 10,
        
        // Individual operation limits
        MAX_VERIFICATION_GAS: 5000000,       // 5M verification gas
        MAX_CALL_GAS: 10000000,              // 10M call gas
        MAX_PRE_VERIFICATION_GAS: 2000000,   // 2M pre-verification gas
        
        // Special limits for account deployment
        DEPLOYMENT_GAS: {
            CALL_GAS_EXTRA: 5000000,         // +5M for callGasLimit
            VERIFICATION_GAS_EXTRA: 3000000, // +3M for verificationGasLimit
            PRE_VERIFICATION_GAS_EXTRA: 2000000, // +2M for preVerificationGas
            TOTAL_ESTIMATE: 15000000         // 15M total for deployment
        },
        
        // Regular operation estimates
        REGULAR_OP_ESTIMATE: 8000000,        // 8M for regular ops
        PER_OP_BASE_GAS: 100000,             // 100K gas per UserOp
        
        // Multipliers
        ESTIMATION_MULTIPLIER: 1.3,          // 30% buffer for estimates
        INIT_CODE_MULTIPLIER: 2.5,           // 2.5x for initCode operations
        EXECUTION_BUFFER_PERCENT: 50         // 50% buffer for execution
    },
    
    // Security & validation
    SECURITY: {
        MIN_BALANCE: '1.0',                  // 1 SONIC minimum balance
        MAX_VERIFICATION_GAS: 5000000,
        VALIDATE_SONIC_GAS: true,            // Enable Sonic gas validation
        REJECT_UNDERPRICED: true             // Reject if < 55 gwei
    },
    
    // Performance
    PERFORMANCE: {
        GAS_UPDATE_INTERVAL: 10000,          // 10 seconds
        BUNDLE_INTERVAL: 15000,              // 15 seconds
        AUTO_BUNDLE: true,
        CACHE_DURATION: 15000                // 15 seconds cache
    },
    
    // Calculator configuration
    CALCULATOR: {
        CLASS_NAME: 'SonicGasCalculator',
        PATH: '../gas/SonicGasCalculator',
        USE_SINGLETON: true,
        ENABLE_LOGGING: true
    }
};

// 🔥 Helper functions for Sonic gas validation
export const SonicGasHelpers = {
    /**
     * Validate if gas price meets Sonic requirements
     */
    validateGasPrice(maxFeePerGas: bigint, maxPriorityFeePerGas: bigint): {
        isValid: boolean;
        errors: string[];
        requiredBaseFee: string;
        actualBaseFee: string;
    } {
        const errors: string[] = [];
        const requirements = SONIC_CONSTANTS.GAS_REQUIREMENTS;
        
        // Check priority fee
        if (maxPriorityFeePerGas !== requirements.PRIORITY_FEE) {
            errors.push(`Priority fee must be ${requirements.PRIORITY_FEE} wei, got ${maxPriorityFeePerGas} wei`);
        }
        
        // Calculate base fee
        const actualBaseFee = maxFeePerGas - maxPriorityFeePerGas;
        const requiredBaseFee = requirements.MIN_BASE_FEE_WITH_BUFFER;
        
        if (actualBaseFee < requiredBaseFee) {
            const actualGwei = Number(actualBaseFee) / 1e9;
            const requiredGwei = Number(requiredBaseFee) / 1e9;
            errors.push(`Base fee ${actualGwei.toFixed(2)} gwei < Sonic minimum ${requiredGwei} gwei (50 Gwei + 10% buffer)`);
        }
        
        return {
            isValid: errors.length === 0,
            errors,
            requiredBaseFee: requiredBaseFee.toString(),
            actualBaseFee: actualBaseFee.toString()
        };
    },
    
    /**
     * Format gas for display
     */
    formatGas(gas: bigint | string): {
        wei: string;
        gwei: string;
        ether: string;
    } {
        const gasBigInt = typeof gas === 'string' ? BigInt(gas) : gas;
        
        return {
            wei: gasBigInt.toString(),
            gwei: (Number(gasBigInt) / 1e9).toFixed(2) + ' gwei',
            ether: (Number(gasBigInt) / 1e18).toFixed(6) + ' S'
        };
    },
    
    /**
     * Get Sonic minimum gas price
     */
    getMinGasPrice(): {
        maxFeePerGas: string;
        maxPriorityFeePerGas: string;
        description: string;
    } {
        const requirements = SONIC_CONSTANTS.GAS_REQUIREMENTS;
        const maxFeePerGas = requirements.MIN_BASE_FEE_WITH_BUFFER + requirements.PRIORITY_FEE;
        
        return {
            maxFeePerGas: maxFeePerGas.toString(),
            maxPriorityFeePerGas: requirements.PRIORITY_FEE.toString(),
            description: `Minimum: 55 gwei base fee + 1 wei priority fee = ${(Number(maxFeePerGas) / 1e9).toFixed(2)} gwei total`
        };
    },
    
    /**
     * Calculate gas buffer
     */
    addBuffer(gas: bigint, percent: number = SONIC_CONSTANTS.GAS_LIMITS.EXECUTION_BUFFER_PERCENT): bigint {
        return gas * BigInt(100 + percent) / 100n;
    },
    
    /**
     * Check if gas is Sonic-compliant
     */
    isSonicCompliant(userOp: any): {
        compliant: boolean;
        issues: string[];
        suggestions: string[];
    } {
        const issues: string[] = [];
        const suggestions: string[] = [];
        
        try {
            // Check maxFeePerGas
            const maxFeePerGas = BigInt(userOp.maxFeePerGas || '0');
            const maxPriorityFeePerGas = BigInt(userOp.maxPriorityFeePerGas || '0');
            
            const gasValidation = this.validateGasPrice(maxFeePerGas, maxPriorityFeePerGas);
            if (!gasValidation.isValid) {
                issues.push(...gasValidation.errors);
                suggestions.push('Set maxFeePerGas to at least 55000000001 wei (55 gwei + 1 wei)');
                suggestions.push('Set maxPriorityFeePerGas to 1 wei (not gwei!)');
            }
            
            // Check gas limits
            const callGas = BigInt(userOp.callGasLimit || '0');
            const verificationGas = BigInt(userOp.verificationGasLimit || '0');
            const preVerificationGas = BigInt(userOp.preVerificationGas || '0');
            
            const limits = SONIC_CONSTANTS.GAS_LIMITS;
            
            if (callGas < 1000000n) {
                issues.push(`callGasLimit ${callGas} is too low for Sonic (minimum 1M recommended)`);
                suggestions.push('Increase callGasLimit to at least 3000000 (3M)');
            }
            
            if (verificationGas < 1000000n) {
                issues.push(`verificationGasLimit ${verificationGas} is too low for Sonic`);
                suggestions.push('Increase verificationGasLimit to at least 2000000 (2M)');
            }
            
            if (preVerificationGas < 100000n) {
                issues.push(`preVerificationGas ${preVerificationGas} is too low for Sonic`);
                suggestions.push('Increase preVerificationGas to at least 500000 (500K)');
            }
            
        } catch (error) {
            issues.push(`Error validating UserOp: ${error}`);
        }
        
        return {
            compliant: issues.length === 0,
            issues,
            suggestions
        };
    }
};

// 🔥 Export combined configuration
export const CONFIG = {
    ...DEFAULT_CONFIG,
    SONIC: SONIC_CONSTANTS,
    HELPERS: SonicGasHelpers
};

// For backward compatibility
export default CONFIG;
