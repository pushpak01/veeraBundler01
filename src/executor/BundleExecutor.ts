import { ethers } from 'ethers';
import { UserOperation } from '../types/index';
import { BlockchainService } from '../blockchain/BlockchainService';
import { DatabaseManager } from '../database/DatabaseManager';
import { MempoolManager } from '../mempool/MempoolManager';
import { sonicGas } from '../gas/SonicGasCalculator'; // 🔥 IMPORT CENTRALIZED CALCULATOR

export class BundleExecutor {
    private blockchainService: BlockchainService;
    private db: DatabaseManager;
    private mempool: MempoolManager;
    private beneficiary: string;
    private isExecuting: boolean = false;
    private executionInterval: NodeJS.Timeout | null = null;
    private bundlingMode: 'auto' | 'manual' = 'manual';
    private lastBundleTime: number = 0;
    private totalBundles: number = 0;
    private successfulBundles: number = 0;
    private defaultEntryPoint: string;
    private consecutiveFailures: number = 0;

    constructor(
        blockchainService: BlockchainService,
        databaseManager: DatabaseManager,
        mempoolManager: MempoolManager,
        beneficiary: string
    ) {
        this.blockchainService = blockchainService;
        this.db = databaseManager;
        this.mempool = mempoolManager;
        this.beneficiary = beneficiary;
        this.defaultEntryPoint = this.blockchainService.getEntryPointAddress();
    }

    async createBundle(): Promise<{
        userOps: UserOperation[];
        userOpHashes: string[];
        bundleHash: string;
    }> {
        const allUserOps = this.mempool.getAll();

        if (allUserOps.length === 0) {
            throw new Error('No UserOperations in mempool');
        }

        // Sort by maxFeePerGas (descending) for optimal revenue
        const sortedUserOps = [...allUserOps].sort((a, b) => {
            const feeA = BigInt(a.maxFeePerGas);
            const feeB = BigInt(b.maxFeePerGas);
            return feeA > feeB ? -1 : feeA < feeB ? 1 : 0;
        });

        // Take up to 10 UserOperations per bundle (gas limit consideration)
        const bundleUserOps = sortedUserOps.slice(0, 10);
        const userOpHashes: string[] = [];

        // Get hashes for all UserOperations in bundle
        for (const userOp of bundleUserOps) {
            try {
                const hash = await this.blockchainService.getUserOpHash(userOp);
                userOpHashes.push(hash);
            } catch (error) {
                console.error('Failed to get hash for UserOperation:', error);
                // Skip this UserOperation if hash cannot be computed
                continue;
            }
        }

        // Create bundle hash (hash of concatenated UserOperation hashes)
        const concatenatedHashes = userOpHashes.join('');
        const bundleHash = ethers.keccak256(ethers.toUtf8Bytes(concatenatedHashes));

        return {
            userOps: bundleUserOps,
            userOpHashes,
            bundleHash
        };
    }

    async executeBundle(): Promise<{
        success: boolean;
        bundleHash?: string;
        txHash?: string;
        error?: string;
        gasUsed?: bigint;
        gasCost?: bigint;
        userOpHashes?: string[];
    }> {
        if (this.isExecuting) {
            return {
                success: false,
                error: 'Another bundle execution is in progress'
            };
        }

        this.isExecuting = true;

        try {
            // Create bundle
            const bundle = await this.createBundle();
            if (bundle.userOps.length === 0) {
                return {
                    success: false,
                    error: 'No valid UserOperations for bundling'
                };
            }

            console.log(`Executing bundle with ${bundle.userOps.length} UserOperations`);

            // 🔥 USE CENTRALIZED CALCULATOR: Detect initCode
            const userOpsWithInitCode = bundle.userOps.filter(op => {
                const hasInitCode = op.initCode && op.initCode !== '0x';
                return hasInitCode;
            });

            if (userOpsWithInitCode.length > 0) {
                console.log(`🔥 Bundle contains ${userOpsWithInitCode.length} UserOps with initCode (account deployment)`);
                console.log('Increasing gas limits for factory deployment...');

                // 🔥 USE CENTRALIZED CALCULATOR: Adjust gas for initCode
                for (const userOp of userOpsWithInitCode) {
                    const sender = userOp.sender;
                    const initCodeLength = (userOp.initCode.length - 2) / 2; // Bytes
                    console.log(`  Deploying account: ${sender}`);
                    console.log(`  InitCode length: ${initCodeLength} bytes`);

                    // Use centralized calculator to adjust gas
                    sonicGas.adjustGasForInitCode(userOp);
                }
            }

            // 🔥 USE CENTRALIZED CALCULATOR: Proper gas estimation
            let estimatedGas: bigint = 0n;
            let estimationError: string | null = null;

            try {
                console.log('⛽ Estimating gas for bundle...');
                estimatedGas = await this.blockchainService.estimateHandleOpsGas(
                    bundle.userOps,
                    this.beneficiary
                );
                console.log(`✅ Gas estimate successful: ${estimatedGas}`);
            } catch (estimateError: any) {
                estimationError = estimateError.message;
                console.warn(`⚠️ Gas estimation failed: ${estimateError.message}`);

                // Try to decode error message
                if (estimateError.info?.error?.data) {
                    console.log('Error data:', estimateError.info.error.data);
                    const decodedError = await this.decodeRevertReason(estimateError.info.error.data);
                    console.log(`📝 Decoded error: ${decodedError}`);
                }

                // 🔥 USE CENTRALIZED CALCULATOR: Fallback estimates
                const hasInitCode = userOpsWithInitCode.length > 0;
                estimatedGas = sonicGas.estimateBundleGas(bundle.userOps, hasInitCode);
            }

            // 🔥 USE CENTRALIZED CALCULATOR: Validate Sonic gas prices
            console.log('\n🔍 Validating Sonic gas prices...');
            let allGasValid = true;
            for (const userOp of bundle.userOps) {
                const validation = sonicGas.validateSonicGasPrice(
                    BigInt(userOp.maxFeePerGas),
                    BigInt(userOp.maxPriorityFeePerGas)
                );
                
                if (!validation.isValid) {
                    console.error(`❌ Invalid Sonic gas for ${userOp.sender}:`);
                    validation.errors.forEach(error => console.error(`   - ${error}`));
                    allGasValid = false;
                } else {
                    console.log(`✅ ${userOp.sender} has valid Sonic gas price`);
                }
            }

            if (!allGasValid) {
                throw new Error('One or more UserOperations have invalid Sonic gas prices');
            }

            // 🔧 Debug logging before execution
            console.log('\n📋 Final UserOp Details:');
            bundle.userOps.forEach((op, i) => {
                const hasInitCode = op.initCode && op.initCode !== '0x';
                console.log(`${i + 1}. ${op.sender}`);
                console.log(`   Nonce: ${op.nonce}`);
                console.log(`   Has initCode: ${hasInitCode ? '✅ YES' : '❌ NO'}`);
                console.log(`   callGas: ${op.callGasLimit}, verificationGas: ${op.verificationGasLimit}, preVerGas: ${op.preVerificationGas}`);
                console.log(`   maxFeePerGas: ${sonicGas.formatGasForLogging(op.maxFeePerGas)}, maxPriorityFee: ${op.maxPriorityFeePerGas}`);
                console.log(`   Paymaster: ${op.paymasterAndData?.substring(0, 42) || 'None'}`);
                if (hasInitCode) {
                    console.log(`   initCode: ${op.initCode.substring(0, 50)}...`);
                }
            });

            // Validate UserOperations before execution
            console.log('\n🔍 Validating UserOperations before execution...');
            const validationResults = await Promise.all(
                bundle.userOps.map(async (op, index) => {
                    try {
                        // Check if account exists (for initCode UserOps)
                        if (op.initCode && op.initCode !== '0x') {
                            const code = await this.blockchainService.getCode(op.sender);
                            if (code !== '0x') {
                                console.warn(`⚠️ Account ${op.sender} already exists but initCode provided!`);
                                // Remove initCode if account exists
                                op.initCode = '0x';
                            }
                        }
                        return { success: true, index };
                    } catch (error) {
                        return { success: false, index, error };
                    }
                })
            );

            const failedValidations = validationResults.filter(r => !r.success);
            if (failedValidations.length > 0) {
                console.error(`❌ ${failedValidations.length} UserOperations failed pre-validation`);
                throw new Error('UserOperation validation failed before execution');
            }

            // 🔥 USE CENTRALIZED CALCULATOR: Execute with proper gas limits
            console.log('\n🚀 Executing handleOps for UserOperation(s)...');

            // Add buffer using centralized calculator
            const gasLimit = sonicGas.addGasBuffer(estimatedGas, 50);
            console.log(`⛽ Using gas limit: ${gasLimit} (${estimatedGas} estimated + 50% buffer)`);

            const result = await this.blockchainService.handleOps(
                bundle.userOps,
                this.beneficiary,
                gasLimit.toString()
            );

            console.log(`✅ Bundle transaction submitted: ${result.txHash}`);

            // Save bundle to database
            try {
                await this.db.saveBundle(
                    bundle.bundleHash,
                    result.txHash,
                    bundle.userOpHashes
                );
                console.log(`✅ Bundle saved to database`);
            } catch (dbError: any) {
                console.error('❌ Failed to save bundle to database:', dbError.message);
                // Continue execution even if database save fails
            }

            // Mark UserOperations as submitted
            for (const userOpHash of bundle.userOpHashes) {
                await this.mempool.markAsSubmitted(userOpHash, result.txHash);
            }

            // Wait for transaction confirmation
            console.log('⏳ Waiting for transaction confirmation...');
            console.log(`⏳ Waiting for transaction: ${result.txHash}`);

            const receipt = await this.blockchainService.waitForTransaction(result.txHash, 180000);

            if (receipt && receipt.status === 1) {
                // Transaction succeeded
                const gasUsed = receipt.gasUsed || 0n;
                const effectiveGasPrice = receipt.gasPrice || (receipt as any).effectiveGasPrice || 0n;
                const gasCost = gasUsed * effectiveGasPrice;

                // Update bundle status
                await this.db.updateBundleStatus(
                    bundle.bundleHash,
                    'confirmed',
                    receipt.blockNumber,
                    gasUsed.toString(),
                    gasCost.toString()
                );

                // Mark UserOperations as confirmed
                for (const userOpHash of bundle.userOpHashes) {
                    await this.mempool.markAsConfirmed(
                        userOpHash,
                        gasUsed.toString(),
                        gasCost.toString()
                    );
                }

                console.log(`✅ Transaction confirmed in block: ${receipt.blockNumber}`);
                console.log(`   Status: Success ✅`);
                console.log(`   Gas used: ${gasUsed}`);

                // Check if accounts were deployed
                for (const userOp of userOpsWithInitCode) {
                    try {
                        const accountCode = await this.blockchainService.getCode(userOp.sender);
                        console.log(`   Account ${userOp.sender} deployed: ${accountCode !== '0x' ? '✅ YES' : '❌ NO'}`);
                    } catch (error) {
                        console.log(`   Account ${userOp.sender} deployment check failed:`, error);
                    }
                }

                this.consecutiveFailures = 0;
                this.successfulBundles++;

                return {
                    success: true,
                    bundleHash: bundle.bundleHash,
                    txHash: result.txHash,
                    gasUsed,
                    gasCost,
                    userOpHashes: bundle.userOpHashes
                };

            } else {
                // Transaction failed or reverted
                console.error(`❌ Transaction confirmed in block: ${receipt?.blockNumber || 'unknown'}`);
                console.error(`   Status: Failed ❌`);
                console.error(`   Gas used: ${receipt?.gasUsed || 'unknown'}`);

                // Try to decode revert reason
                let revertReason = 'Unknown';
                if (receipt) {
                    revertReason = await this.decodeTransactionRevertReason(result.txHash, receipt);
                }

                console.error(`   Revert reason: ${revertReason}`);

                const gasUsed = receipt?.gasUsed || 0n;
                const effectiveGasPrice = receipt?.gasPrice || (receipt as any).effectiveGasPrice || 0n;

                await this.db.updateBundleStatus(
                    bundle.bundleHash,
                    'failed',
                    receipt?.blockNumber,
                    receipt?.gasUsed?.toString(),
                    receipt ? ethers.formatEther(gasUsed * effectiveGasPrice) : undefined
                );

                for (const userOpHash of bundle.userOpHashes) {
                    await this.mempool.markAsFailed(userOpHash, revertReason);
                }

                this.consecutiveFailures++;

                return {
                    success: false,
                    bundleHash: bundle.bundleHash,
                    txHash: result.txHash,
                    error: `Transaction reverted: ${revertReason}`
                };
            }

        } catch (error: any) {
            console.error('❌ Bundle execution failed:', error.message);

            // Better error analysis
            let errorDetails = error.message;

            // Check for specific error patterns
            if (error.message?.includes('AA24') || error.message?.includes('signature error')) {
                errorDetails = 'Signature validation failed - check UserOp signature';
            } else if (error.message?.includes('initCode') || error.message?.includes('factory')) {
                errorDetails = 'Account deployment failed - factory call reverted or invalid initCode';
            } else if (error.message?.includes('gas') || error.message?.includes('out of gas')) {
                errorDetails = 'Insufficient gas - increase gas limits';
            } else if (error.message?.includes('paymaster') || error.message?.includes('deposit')) {
                errorDetails = 'Paymaster validation failed - check paymaster deposit';
            } else if (error.message?.includes('nonce')) {
                errorDetails = 'Nonce validation failed';
            } else if (error.message?.includes('Sonic gas')) {
                errorDetails = 'Invalid Sonic gas price - use 55+ gwei base fee and 1 wei priority';
            }

            // Log the full error for debugging
            console.error('Stack trace:', error.stack);

            if (error.info?.error?.data) {
                console.error('Raw error data:', error.info.error.data);
                const decoded = await this.decodeRevertReason(error.info.error.data);
                console.error(`Decoded error: ${decoded}`);
                errorDetails += ` | Decoded: ${decoded}`;
            }

            this.consecutiveFailures++;

            return {
                success: false,
                error: errorDetails
            };
        } finally {
            this.isExecuting = false;
            this.totalBundles++;
        }
    }

    private async decodeRevertReason(errorData: string): Promise<string> {
        try {
            // EntryPoint v0.6 error signatures
            const errorSignatures = [
                'FailedOp(uint256,string)',
                'FailedOp(uint256,address,string)',
                'SignatureValidationFailed(address)',
                'PostOpReverted(bytes32,address,uint256,bytes)'
            ];

            for (const sig of errorSignatures) {
                try {
                    const iface = new ethers.Interface([`error ${sig}`]);
                    const decoded = iface.parseError(errorData);
                    if (decoded) {
                        if (sig.startsWith('FailedOp')) {
                            return `FailedOp: ${decoded.args[decoded.args.length - 1]}`;
                        }
                        return sig;
                    }
                } catch (e) {
                    // Try next signature
                }
            }

            // Try to decode as string
            if (errorData.length >= 138) {
                try {
                    const hexString = '0x' + errorData.slice(138);
                    const decoded = ethers.decodeBytes32String(hexString);
                    if (decoded.trim()) return decoded;
                } catch (e) {
                    // Not a string
                }
            }

            return `Hex data: ${errorData.substring(0, 100)}...`;
        } catch (e) {
            return `Could not decode: ${errorData.substring(0, 50)}...`;
        }
    }

    private async decodeTransactionRevertReason(txHash: string, receipt: any): Promise<string> {
        try {
            const provider = this.blockchainService.getProvider();

            // Check logs for FailedOp events
            if (receipt.logs && receipt.logs.length > 0) {
                const entryPointInterface = new ethers.Interface([
                    'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
                    'event UserOperationRevertReason(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)',
                    'event PostOpReverted(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)'
                ]);

                for (const log of receipt.logs) {
                    try {
                        const parsed = entryPointInterface.parseLog(log);
                        if (parsed && (parsed.name === 'UserOperationRevertReason' || parsed.name === 'PostOpReverted')) {
                            const revertBytes = parsed.args.revertReason;
                            try {
                                return ethers.toUtf8String(revertBytes).replace(/\0/g, '');
                            } catch (e) {
                                return `Bytes revert: ${revertBytes}`;
                            }
                        }
                    } catch (e) {
                        // Not an EntryPoint event
                    }
                }
            }

            // Try to replay transaction via eth_call to get revert reason
            try {
                const tx = await provider.getTransaction(txHash);
                if (tx) {
                    await provider.call({
                        to: tx.to,
                        data: tx.data,
                        from: tx.from,
                        value: tx.value
                    });
                }
            } catch (callError: any) {
                if (callError.data) {
                    return await this.decodeRevertReason(callError.data);
                }
                return callError.message || 'Call reverted';
            }

            return 'No revert reason found in logs';
        } catch (error: any) {
            return `Error decoding revert: ${error.message}`;
        }
    }

    async createAndSendBundle(entryPoint?: string): Promise<any> {
        const targetEntryPoint = entryPoint || this.defaultEntryPoint;

        console.log(`📦 Creating bundle for entry point: ${targetEntryPoint}`);

        // Get UserOperations from mempool
        const userOps = this.mempool.getPendingUserOperations(targetEntryPoint);

        if (userOps.length === 0) {
            console.log('📭 No UserOperations in mempool');
            return {
                success: false,
                error: 'No UserOperations in mempool',
                userOpsCount: 0
            };
        }

        console.log(`📊 Processing ${userOps.length} UserOperations`);

        try {
            // Create bundle transaction
            const tx = await this.createBundleTransaction(userOps, targetEntryPoint);

            // Send to blockchain
            const txResponse = await this.blockchainService.sendTransaction(tx);

            this.lastBundleTime = Date.now();
            this.totalBundles++;
            this.successfulBundles++;
            this.consecutiveFailures = 0;

            // Generate bundle hash for tracking
            const bundleHash = this.generateBundleHash(userOps);

            // Save bundle to database
            const userOpHashes = userOps.map(op => op.userOpHash || op.hash);
            await this.db.saveBundle(bundleHash, txResponse.hash, userOpHashes);

            // Update UserOperation status in mempool
            userOps.forEach(op => {
                const hash = op.userOpHash || op.hash;
                this.mempool.updateUserOpStatus(hash, 'bundled', txResponse.hash);
            });

            console.log(`✅ Bundle sent successfully! Tx Hash: ${txResponse.hash}`);

            return {
                success: true,
                bundleHash: bundleHash,
                transactionHash: txResponse.hash,
                userOpsCount: userOps.length,
                timestamp: new Date().toISOString()
            };

        } catch (error: any) {
            console.error('❌ Bundle execution failed:', error);
            this.totalBundles++;
            this.consecutiveFailures++;

            return {
                success: false,
                error: error.message,
                userOpsCount: userOps.length
            };
        }
    }

    private generateBundleHash(userOps: any[]): string {
        // Generate a unique hash for this bundle
        const data = userOps.map(op => op.userOpHash || op.hash || op.sender + op.nonce).join('');
        return '0x' + require('crypto').createHash('sha256').update(data).digest('hex').slice(0, 64);
    }

    private async createBundleTransaction(userOps: any[], entryPoint: string): Promise<any> {
        // Get entry point ABI
        const entryPointAbi = this.blockchainService.getEntryPointAbi();

        // Prepare ops array for handleOps
        const ops = userOps.map(op => ({
            sender: op.sender,
            nonce: op.nonce,
            initCode: op.initCode || '0x',
            callData: op.callData,
            callGasLimit: op.callGasLimit,
            verificationGasLimit: op.verificationGasLimit,
            preVerificationGas: op.preVerificationGas,
            maxFeePerGas: op.maxFeePerGas,
            maxPriorityFeePerGas: op.maxPriorityFeePerGas,
            paymasterAndData: op.paymasterAndData || '0x',
            signature: op.signature
        }));

        // Encode the transaction data
        const data = this.blockchainService.encodeFunctionCall(
            'handleOps',
            [ops, this.beneficiary],
            entryPointAbi
        );

        // 🔥 USE CENTRALIZED CALCULATOR: Estimate gas
        const hasInitCode = userOps.some(op => op.initCode && op.initCode !== '0x');
        const estimatedGas = sonicGas.estimateBundleGas(userOps, hasInitCode);
        const gasLimit = sonicGas.addGasBuffer(estimatedGas, 50);

        return {
            to: entryPoint,
            data: data,
            gasLimit: gasLimit,
            chainId: await this.blockchainService.getChainId()
        };
    }

    startAutoExecution(intervalMs: number = 30000): void {
        if (this.executionInterval) {
            clearInterval(this.executionInterval);
        }

        this.executionInterval = setInterval(async () => {
            const pendingCount = this.mempool.getPendingCount();

            if (pendingCount > 0) {
                console.log(`\n${'='.repeat(60)}`);
                console.log(`🔄 Auto-executing bundle (${pendingCount} pending UserOperations)`);
                console.log(`${'='.repeat(60)}`);

                try {
                    const result = await this.executeBundle();

                    if (result.success) {
                        console.log(`✅ Auto-execution successful!`);
                        console.log(`   Bundle Hash: ${result.bundleHash}`);
                        console.log(`   TX Hash: ${result.txHash}`);
                        this.consecutiveFailures = 0;
                    } else {
                        console.error(`❌ Auto-execution failed: ${result.error}`);
                        this.consecutiveFailures++;

                        // Adjust interval based on failures
                        if (this.consecutiveFailures >= 3) {
                            console.log('⚠️ Multiple consecutive failures, increasing interval');
                            this.stopAutoExecution();
                            const newInterval = Math.min(intervalMs * 2, 300000);
                            this.startAutoExecution(newInterval);
                        }
                    }
                } catch (error) {
                    console.error('❌ Auto-execution error:', error);
                    this.consecutiveFailures++;
                }
            }
        }, intervalMs);

        console.log(`✅ Auto-execution started with interval ${intervalMs}ms`);
        this.bundlingMode = 'auto';
    }

    stopAutoExecution(): void {
        if (this.executionInterval) {
            clearInterval(this.executionInterval);
            this.executionInterval = null;
            console.log('Auto-execution stopped');
        }
        this.bundlingMode = 'manual';
    }

    getExecutionStatus(): {
        isExecuting: boolean;
        pendingCount: number;
        consecutiveFailures: number;
    } {
        return {
            isExecuting: this.isExecuting,
            pendingCount: this.mempool.getPendingCount(),
            consecutiveFailures: this.consecutiveFailures
        };
    }

    async manualExecute(): Promise<{
        success: boolean;
        message: string;
        details?: any;
    }> {
        const pendingCount = this.mempool.getPendingCount();

        if (pendingCount === 0) {
            return {
                success: false,
                message: 'No pending UserOperations to execute'
            };
        }

        console.log(`🔄 Manual bundle execution triggered (${pendingCount} pending)`);

        try {
            const result = await this.executeBundle();

            if (result.success) {
                return {
                    success: true,
                    message: 'Bundle executed successfully',
                    details: {
                        bundleHash: result.bundleHash,
                        txHash: result.txHash,
                        gasUsed: result.gasUsed,
                        gasCost: result.gasCost
                    }
                };
            } else {
                return {
                    success: false,
                    message: `Bundle execution failed: ${result.error}`,
                    details: result
                };
            }
        } catch (error: any) {
            return {
                success: false,
                message: `Manual execution error: ${error.message}`
            };
        }
    }

    // Add getter methods
    getLastBundleTime(): number {
        return this.lastBundleTime;
    }

    getTotalBundles(): number {
        return this.totalBundles;
    }

    getSuccessRate(): number {
        return this.totalBundles > 0 ? (this.successfulBundles / this.totalBundles) * 100 : 0;
    }

    setBundlingMode(mode: 'auto' | 'manual'): void {
        this.bundlingMode = mode;
        console.log(`🔧 Bundling mode set to: ${mode}`);

        if (mode === 'auto') {
            this.startAutoExecution();
        } else {
            this.stopAutoExecution();
        }
    }

    getBundlingMode(): string {
        return this.bundlingMode;
    }
}
