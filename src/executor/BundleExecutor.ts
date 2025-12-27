import { ethers } from 'ethers';
import { UserOperation } from '../types/index';
import { BlockchainService } from '../blockchain/BlockchainService';
import { DatabaseManager } from '../database/DatabaseManager';
import { MempoolManager } from '../mempool/MempoolManager';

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
            
            // 🔧 CRITICAL FIX: Check for UserOps with initCode (account deployment)
            const userOpsWithInitCode = bundle.userOps.filter(op => 
                op.initCode && op.initCode !== '0x' && op.initCode !== '0x'
            );
            
            if (userOpsWithInitCode.length > 0) {
                console.log(`⚠️ Bundle contains ${userOpsWithInitCode.length} UserOps with initCode (account deployment)`);
                console.log('Increasing gas limits for factory deployment...');
                
                // 🔧 CRITICAL FIX: Adjust gas limits for initCode UserOps
                // Account deployment via factory needs significantly more gas
                for (const userOp of userOpsWithInitCode) {
                    const sender = userOp.sender;
                    console.log(`  Deploying account: ${sender}`);
                    console.log(`  InitCode length: ${(userOp.initCode.length - 2) / 2} bytes`);
                    
                    // Parse current gas values
                    const currentCallGas = BigInt(userOp.callGasLimit);
                    const currentVerificationGas = BigInt(userOp.verificationGasLimit);
                    const currentPreVerificationGas = BigInt(userOp.preVerificationGas);
                    
                    // 🔧 CRITICAL: Account creation needs MUCH more gas
                    // Factory.createAccount() + account initialization = ~500k-1M gas
                    const INIT_CODE_EXTRA_GAS = 1000000n; // 1M extra gas for deployment
                    
                    // Increase all gas limits for deployment
                    userOp.callGasLimit = (currentCallGas + INIT_CODE_EXTRA_GAS).toString();
                    userOp.verificationGasLimit = (currentVerificationGas + INIT_CODE_EXTRA_GAS).toString();
                    userOp.preVerificationGas = (currentPreVerificationGas + 200000n).toString(); // Extra for validation
                    
                    console.log(`  Adjusted gas limits:`);
                    console.log(`    callGasLimit: ${currentCallGas} → ${userOp.callGasLimit}`);
                    console.log(`    verificationGasLimit: ${currentVerificationGas} → ${userOp.verificationGasLimit}`);
                    console.log(`    preVerificationGas: ${currentPreVerificationGas} → ${userOp.preVerificationGas}`);
                }
            }

            // 🔧 NEW: Try to estimate gas with adjusted values
            let estimatedGas: bigint | null = null;
            let estimatedGasSuccess = false;
            
            try {
                console.log('Estimating gas for bundle...');
                estimatedGas = await this.blockchainService.estimateHandleOpsGas(
                    bundle.userOps,
                    this.beneficiary
                );
                estimatedGasSuccess = true;
                console.log(`✅ Gas estimate successful: ${estimatedGas}`);
            } catch (estimateError: any) {
                console.warn(`⚠️ Gas estimation failed: ${estimateError.message}`);
                
                // 🔧 CRITICAL: If estimation fails, check if it's an initCode issue
                if (estimateError.message?.includes('initCode') || 
                    estimateError.message?.includes('factory') ||
                    estimateError.message?.includes('deployment')) {
                    
                    console.log('Gas estimation failed due to initCode - applying emergency gas boost');
                    
                    // Emergency gas boost for all UserOps
                    for (const userOp of bundle.userOps) {
                        const currentCallGas = BigInt(userOp.callGasLimit);
                        const currentVerificationGas = BigInt(userOp.verificationGasLimit);
                        
                        // Double the gas limits for safety
                        userOp.callGasLimit = (currentCallGas * 2n).toString();
                        userOp.verificationGasLimit = (currentVerificationGas * 2n).toString();
                        
                        // Ensure minimum gas for account deployment
                        if (userOp.initCode && userOp.initCode !== '0x') {
                            const MIN_GAS_FOR_DEPLOYMENT = 3000000n;
                            if (BigInt(userOp.callGasLimit) < MIN_GAS_FOR_DEPLOYMENT) {
                                userOp.callGasLimit = MIN_GAS_FOR_DEPLOYMENT.toString();
                            }
                        }
                    }
                }
            }

            // 🔧 NEW: Debug logging before execution
            console.log('\n📋 Final UserOp Gas Limits:');
            bundle.userOps.forEach((op, i) => {
                const hasInitCode = op.initCode && op.initCode !== '0x';
                console.log(`${i + 1}. ${op.sender.substring(0, 10)}...`);
                console.log(`   callGas: ${op.callGasLimit}, verificationGas: ${op.verificationGasLimit}`);
                console.log(`   hasInitCode: ${hasInitCode ? '✅ YES' : '❌ NO'}`);
                if (hasInitCode) {
                    console.log(`   initCode: ${op.initCode.substring(0, 50)}...`);
                }
            });

            // Execute on blockchain
            console.log('\n🚀 Calling handleOps on EntryPoint...');
            const result = await this.blockchainService.handleOps(
                bundle.userOps,
                this.beneficiary
            );

            console.log(`✅ Bundle transaction submitted: ${result.txHash}`);

            // Save bundle to database
            const bundleId = await this.db.saveBundle(
                bundle.bundleHash,
                result.txHash,
                bundle.userOpHashes
            );

            console.log(`Bundle ${bundleId} saved to database`);

            // Mark UserOperations as submitted
            for (const userOpHash of bundle.userOpHashes) {
                await this.mempool.markAsSubmitted(userOpHash, result.txHash);
            }

            // 🔧 NEW: Wait with timeout and better error handling
            console.log('⏳ Waiting for transaction confirmation...');
            const receipt = await this.blockchainService.waitForTransaction(result.txHash, 120000); // 2 minute timeout

            if (receipt && receipt.status === 1) {
                // Transaction succeeded
                const gasUsed = receipt.gasUsed;
                const effectiveGasPrice = receipt.gasPrice || (receipt as any).effectiveGasPrice || 0n;
                const gasCost = gasUsed * effectiveGasPrice;

                // Update bundle status
                await this.db.updateBundleStatus(
                    bundle.bundleHash,
                    'confirmed',
                    receipt.blockNumber,
                    gasUsed.toString(),
                );

                // Mark UserOperations as confirmed
                for (const userOpHash of bundle.userOpHashes) {
                    await this.mempool.markAsConfirmed(
                        userOpHash,
                        gasUsed.toString(),
                        gasCost.toString()
                    );
                }

                console.log(`✅ Bundle confirmed in block ${receipt.blockNumber}`);
                console.log(`   Gas used: ${gasUsed}`);
                console.log(`   Gas cost: ${ethers.formatEther(gasCost)} SONIC`);
                
                // 🔧 NEW: Check if accounts were deployed
                for (const userOp of bundle.userOps) {
                    if (userOp.initCode && userOp.initCode !== '0x') {
                        const accountCode = await this.blockchainService.getCode(userOp.sender);
                        console.log(`   Account ${userOp.sender.substring(0, 10)}... deployed: ${accountCode !== '0x' ? '✅ YES' : '❌ NO'}`);
                    }
                }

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
                const errorMessage = receipt ? 'Transaction reverted' : 'Transaction not confirmed';
                console.error(`❌ Bundle failed: ${errorMessage}`);

                // 🔧 NEW: Try to get revert reason
                let revertReason = 'Unknown';
                try {
                    // Check if we can get the revert reason from logs
                    if (receipt && receipt.logs) {
                        // Look for FailedOp events
                        const failedOpLogs = receipt.logs.filter(log => 
                            log.topics && log.topics[0] === ethers.id('FailedOp(uint256,string)')
                        );
                        
                        if (failedOpLogs.length > 0) {
                            const iface = new ethers.Interface([
                                'event FailedOp(uint256 indexed opIndex, string reason)'
                            ]);
                            const parsed = iface.parseLog(failedOpLogs[0]);
                            revertReason = `FailedOp: ${parsed?.args?.reason || "unknown"} at index ${parsed?.args?.opIndex || "unknown"}`;
                        }
                    }
                } catch (parseError) {
                    // Could not parse revert reason
                }

                await this.db.updateBundleStatus(
                    bundle.bundleHash,
                    'failed',
                    undefined,
                    undefined,
                    revertReason
                );

                for (const userOpHash of bundle.userOpHashes) {
                    await this.mempool.markAsFailed(userOpHash, revertReason);
                }

                return {
                    success: false,
                    bundleHash: bundle.bundleHash,
                    txHash: result.txHash,
                    error: `${errorMessage}: ${revertReason}`
                };
            }

        } catch (error: any) {
            console.error('❌ Bundle execution failed:', error.message);
            
            // 🔧 NEW: Better error analysis
            let errorDetails = error.message;
            
            // Check for specific error patterns
            if (error.message?.includes('AA24')) {
                errorDetails = 'Signature error - check UserOp signature validation';
            } else if (error.message?.includes('initCode') || error.message?.includes('factory')) {
                errorDetails = 'Account deployment failed - factory call reverted';
            } else if (error.message?.includes('gas')) {
                errorDetails = 'Insufficient gas - increase gas limits';
            } else if (error.message?.includes('paymaster')) {
                errorDetails = 'Paymaster validation failed - check paymaster deposit';
            }
            
            // Log the full error for debugging
            if (error.stack) {
                console.error('Stack trace:', error.stack);
            }
            
            if (error.info?.error?.data) {
                console.error('Error data:', error.info.error.data);
                
                // Try to decode FailedOp error
                try {
                    const iface = new ethers.Interface([
                        'error FailedOp(uint256 opIndex, string reason)'
                    ]);
                    const decoded = iface.parseError(error.info.error.data);
                    console.error(`Decoded FailedOp: Index=${decoded?.args?.[0] || "unknown"}, Reason="${decoded?.args?.[1] || "unknown"}"`);
                    errorDetails = `FailedOp: ${decoded?.args?.[1] || "unknown"} at index ${decoded?.args?.[0] || "unknown"}`;
                } catch (decodeError) {
                    // Not a FailedOp error
                }
            }

            return {
                success: false,
                error: errorDetails
            };
        } finally {
            this.isExecuting = false;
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
        
        // Get gas estimate
        const gasLimit = await this.estimateBundleGas(userOps);
        
        return {
            to: entryPoint,
            data: data,
            gasLimit: gasLimit,
            chainId: await this.blockchainService.getChainId()
        };
    }
    
    private async estimateBundleGas(userOps: any[]): Promise<bigint> {
        // Simple estimation - each UserOp ~100k gas + base 21k
        const baseGas = 21000n;
        const perOpGas = 100000n;
        
        // Add extra gas for initCode operations
        let initCodeGas = 0n;
        for (const op of userOps) {
            if (op.initCode && op.initCode !== '0x') {
                initCodeGas += 1000000n; // Extra gas for account deployment
            }
        }
        
        return baseGas + (BigInt(userOps.length) * perOpGas) + initCodeGas;
    }

    startAutoExecution(intervalMs: number = 15000): void {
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
                    } else {
                        console.error(`❌ Auto-execution failed: ${result.error}`);
                        
                        // 🔧 NEW: If failed due to gas, increase interval to avoid spam
                        if (result.error?.includes('gas') || result.error?.includes('reverted')) {
                            console.log('⚠️ Increasing auto-execution interval due to failures');
                            this.stopAutoExecution();
                            this.startAutoExecution(intervalMs * 2); // Double the interval
                        }
                    }
                } catch (error) {
                    console.error('❌ Auto-execution error:', error);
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
    } {
        return {
            isExecuting: this.isExecuting,
            pendingCount: this.mempool.getPendingCount()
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
            this.startAutoBundling();
        } else {
            this.stopAutoBundling();
        }
    }
    
    getBundlingMode(): string {
        return this.bundlingMode;
    }
    
    private startAutoBundling(): void {
        console.log('⏰ Starting auto-bundling every 30 seconds');
        if (this.executionInterval) {
            clearInterval(this.executionInterval);
        }
        
        this.executionInterval = setInterval(async () => {
            const pendingCount = this.mempool.getPendingCount();
            if (pendingCount > 0) {
                console.log(`🔄 Auto-bundling ${pendingCount} pending UserOperations`);
                await this.createAndSendBundle();
            }
        }, 30000);
    }
    
    private stopAutoBundling(): void {
        console.log('⏹️ Stopping auto-bundling');
        if (this.executionInterval) {
            clearInterval(this.executionInterval);
            this.executionInterval = null;
        }
    }
}
