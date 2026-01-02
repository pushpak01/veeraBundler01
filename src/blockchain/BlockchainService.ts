import { ethers, Contract, Wallet } from 'ethers';
import EntryPointABI from '../abis/EntryPoint.json';
import { UserOperation } from '../types/index';
import { sonicGas } from '../gas/SonicGasCalculator';
import { ChainManager } from '../config/chains';

export class BlockchainService {
    private provider: ethers.JsonRpcProvider;
    private entryPointContract: Contract;
    private signer: Wallet;
    public chainId: number;
    private chainManager: ChainManager;
    private isSonicChain: boolean;

    constructor(
        rpcUrl: string,
        entryPointAddress: string,
        privateKey: string
    ) {
        this.provider = new ethers.JsonRpcProvider(rpcUrl);

        // IMPORTANT: Make sure EntryPointABI is the actual ABI array
        const abi = Array.isArray(EntryPointABI) ? EntryPointABI :
                   (EntryPointABI as any).abi ? (EntryPointABI as any).abi : [];

        if (abi.length === 0) {
            throw new Error('Invalid EntryPoint ABI. Check src/abis/EntryPoint.json');
        }

        this.entryPointContract = new Contract(
            entryPointAddress,
            abi,
            this.provider
        );

        this.signer = new Wallet(privateKey, this.provider);
        this.chainId = 14601; // Sonic Testnet
        this.chainManager = ChainManager.getInstance();
        this.isSonicChain = this.chainId === 14601;

        // 🔥 LOG SONIC CONFIGURATION
        if (this.isSonicChain) {
            console.log('🔥 Sonic BlockchainService Initialized');
            console.log(`   EntryPoint: ${entryPointAddress}`);
            console.log(`   Chain ID: ${this.chainId}`);
            console.log(`   Bundler Address: ${this.signer.address}`);
        }
    }

    /**
     * ✅ FIXED: Proper simulateValidation with correct tuple format
     * This is where EntryPoint validates signatures via smart accounts
     */
    async simulateValidation(userOp: UserOperation): Promise<{
        success: boolean;
        error?: string;
        data?: any;
    }> {
        console.log('\n🧪 Starting simulateValidation...');
        console.log('   Sender:', userOp.sender);
        console.log('   Signature length:', (userOp.signature.length - 2) / 2, 'bytes');
        console.log('   Note: EntryPoint will call smartAccount.validateUserOp()');

        try {
            const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

            // ✅ CRITICAL FIX: EntryPoint v0.6 expects tuple format
            const userOpTuple = [
                userOp.sender,
                userOp.nonce,
                userOp.initCode,
                userOp.callData,
                userOp.callGasLimit,
                userOp.verificationGasLimit,
                userOp.preVerificationGas,
                userOp.maxFeePerGas,
                userOp.maxPriorityFeePerGas,
                userOp.paymasterAndData,
                userOp.signature
            ];

            console.log('📤 Sending UserOperation to EntryPoint for validation:');
            console.log('   Smart account will validate signature');
            console.log('   Nonce:', userOp.nonce);

            // ⚠️ In v0.6, simulateValidation ALWAYS reverts with ValidationResult
            await entryPointWithSigner.simulateValidation.staticCall(userOpTuple);

            // If it doesn't revert, something is wrong (should never happen in v0.6)
            console.warn('⚠️ simulateValidation did not revert (unexpected for v0.6)');
            return {
                success: true,
                data: { message: 'No revert - validation passed (unexpected)' }
            };

        } catch (error: any) {
            console.log('🔍 simulateValidation reverted (expected for v0.6):', {
                revertName: error.revert?.name,
                shortMessage: error.shortMessage?.substring(0, 100)
            });

            // In v0.6, simulateValidation ALWAYS reverts with ValidationResult
            if (error.revert?.name === 'ValidationResult') {
                try {
                    const validationData = error.revert.args;

                    // SIMPLIFIED PARSING - just check if we can extract basic info
                    if (validationData && validationData.length >= 1) {
                        const returnInfo = validationData[0];

                        // Try to parse safely
                        if (returnInfo && Array.isArray(returnInfo) && returnInfo.length >= 3) {
                            const preOpGas = returnInfo[0]?.toString() || '0';
                            const prefund = returnInfo[1]?.toString() || '0';
                            const sigFailed = returnInfo[2] === true; // ✅ CORRECT: true means signature FAILED

                            console.log('✅ Parsed ValidationResult:', {
                                preOpGas,
                                prefund,
                                sigFailed: sigFailed ? '❌ YES (AA24 error!)' : '✅ NO',
                                note: 'v0.6 always reverts, sigFailed=true means smart account rejected signature'
                            });

                            if (sigFailed) {
                                // AA24/AA25 signature error
                                let errorType = 'AA24';
                                let errorMsg = 'AA24 signature error - Smart account rejected signature';

                                // Check for paymaster
                                if (validationData.length >= 4) {
                                    const paymasterInfo = validationData[3];
                                    if (paymasterInfo && Array.isArray(paymasterInfo) && paymasterInfo.length > 0) {
                                        const paymasterAddr = paymasterInfo[0];
                                        if (paymasterAddr && paymasterAddr !== '0x0000000000000000000000000000000000000000') {
                                            errorType = 'AA25';
                                            errorMsg = 'AA25 paymaster signature error - Paymaster signature validation failed';
                                        }
                                    }
                                }

                                return {
                                    success: false,
                                    error: errorMsg,
                                    data: {
                                        errorCode: errorType,
                                        sigFailed: true,
                                        preOpGas,
                                        prefund,
                                        note: 'sigFailed=true means smart account rejected the signature'
                                    }
                                };
                            } else {
                                // ✅ Validation passed (sigFailed = false)
                                console.log('✅ Smart account accepted signature: sigFailed=false');
                                return {
                                    success: true,
                                    data: {
                                        sigFailed: false,
                                        preOpGas,
                                        prefund,
                                        note: 'Smart account validation passed'
                                    }
                                };
                            }
                        } else {
                            console.error('❌ returnInfo is not valid array:', returnInfo);
                        }
                    } else {
                        console.error('❌ validationData is empty or invalid');
                    }
                } catch (parseError: any) {
                    console.error('❌ Failed to parse ValidationResult:', parseError.message);
                }
            } else {
                console.log('⚠️ Not a ValidationResult revert:', error.revert?.name);
            }

            // If not ValidationResult or parsing failed
            return {
                success: false,
                error: 'Validation failed - simulateValidation reverted',
                data: {
                    originalError: error.shortMessage || error.message,
                    revertName: error.revert?.name,
                    suggestion: 'Check EntryPoint ABI compatibility and UserOperation format'
                }
            };
        }
    }

    /**
     * ✅ Get UserOperation hash from EntryPoint
     */
    async getUserOpHash(userOp: UserOperation): Promise<string> {
        try {
            console.log('🔗 Getting UserOp hash from EntryPoint...');

            // Create copy without signature for hash calculation
            const userOpForHash = { ...userOp, signature: "0x" };

            // ✅ CRITICAL: Must pass as tuple (same as client does)
            const userOpTuple = [
                userOpForHash.sender,
                userOpForHash.nonce,
                userOpForHash.initCode,
                userOpForHash.callData,
                userOpForHash.callGasLimit,
                userOpForHash.verificationGasLimit,
                userOpForHash.preVerificationGas,
                userOpForHash.maxFeePerGas,
                userOpForHash.maxPriorityFeePerGas,
                userOpForHash.paymasterAndData,
                userOpForHash.signature
            ];

            console.log('   Getting hash from EntryPoint.getUserOpHash()');
            console.log('   Sender:', userOpForHash.sender);

            const hash = await this.entryPointContract.getUserOpHash.staticCall(userOpTuple);
            console.log('✅ EntryPoint returned hash:', hash);
            return hash;

        } catch (error: any) {
            console.error('❌ Failed to get UserOp hash from EntryPoint:', error.message);
            throw new Error(`Failed to compute hash: ${error.message}`);
        }
    }

    /**
     * Get nonce for a sender
     */
    async getNonce(sender: string, key: number = 0): Promise<string> {
        try {
            const nonce = await this.entryPointContract.getNonce(sender, key);
            console.log(`📝 Nonce for ${sender}:`, nonce);
            return nonce;
        } catch (error: any) {
            console.error('⚠️ Failed to get nonce, returning 0:', error.message);
            return '0x0';
        }
    }

    /**
     * Handle UserOperations
     */
    async handleOps(
        userOps: UserOperation[],
        beneficiary: string,
        gasLimit?: string
    ): Promise<{ txHash: string; gasEstimate: bigint }> {
        console.log(`🚀 Executing handleOps for ${userOps.length} UserOperation(s)...`);

        const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

        try {
            // Check for initCode UserOps
            const userOpsWithInitCode = userOps.filter(op =>
                op.initCode && op.initCode !== '0x'
            );

            // Get Sonic gas price
            console.log('🔥 Getting Sonic gas price...');
            const gasPrice = await sonicGas.calculateGasPrice(this.provider);

            // Validate gas prices for Sonic
            if (this.isSonicChain) {
                console.log('🔍 Validating Sonic gas prices for all UserOps...');
                for (const userOp of userOps) {
                    const validation = sonicGas.validateSonicGasPrice(
                        BigInt(userOp.maxFeePerGas),
                        BigInt(userOp.maxPriorityFeePerGas)
                    );
                    if (!validation.isValid) {
                        console.error(`❌ UserOp ${userOp.sender} has invalid Sonic gas:`);
                        validation.errors.forEach(err => console.error(`   - ${err}`));
                        throw new Error(`Invalid Sonic gas price for ${userOp.sender}`);
                    }
                }
            }

            let estimatedGas: bigint = 0n;

            if (userOpsWithInitCode.length > 0) {
                console.log(`⚠️ Bundle contains ${userOpsWithInitCode.length} UserOps with initCode`);
                console.log('Increasing gas limits for factory deployment...');

                // Adjust gas for initCode
                const adjustedUserOps = [...userOps].map(op => {
                    if (op.initCode && op.initCode !== '0x') {
                        console.log(`  Adjusting gas for ${op.sender} (initCode: ${op.initCode.length} bytes)`);
                        return sonicGas.adjustGasForInitCode(op);
                    }
                    return op;
                });

                // Estimate gas for deployment bundle
                estimatedGas = sonicGas.estimateBundleGas(adjustedUserOps, true);
                const gasLimitWithBuffer = sonicGas.addGasBuffer(estimatedGas, 50);

                console.log('📊 Deployment Bundle Gas Info:', {
                    estimate: estimatedGas.toString(),
                    limit: gasLimitWithBuffer.toString(),
                    buffer: '50%',
                    gasPrice: `${sonicGas.formatGasForLogging(BigInt(gasPrice.maxFeePerGas))}`
                });

                console.log('⚡ Sending transaction with Sonic gas prices...');
                const tx = await entryPointWithSigner.handleOps(adjustedUserOps, beneficiary, {
                    gasLimit: gasLimitWithBuffer,
                    maxFeePerGas: gasPrice.maxFeePerGas,
                    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas
                });

                console.log('✅ Transaction sent with initCode support:', tx.hash);
                return { txHash: tx.hash, gasEstimate: estimatedGas };

            } else {
                // No initCode - normal execution
                console.log('⛽ Estimating gas for normal bundle...');

                // Estimate gas
                estimatedGas = sonicGas.estimateBundleGas(userOps, false);
                const gasLimitWithBuffer = gasLimit
                    ? BigInt(gasLimit)
                    : sonicGas.addGasBuffer(estimatedGas, 30);

                console.log('📊 Normal Bundle Gas Info:', {
                    estimate: estimatedGas.toString(),
                    limit: gasLimitWithBuffer.toString(),
                    gasPrice: `${sonicGas.formatGasForLogging(BigInt(gasPrice.maxFeePerGas))}`
                });

                console.log('⚡ Sending transaction with Sonic gas prices...');
                const tx = await entryPointWithSigner.handleOps(userOps, beneficiary, {
                    gasLimit: gasLimitWithBuffer,
                    maxFeePerGas: gasPrice.maxFeePerGas,
                    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas
                });

                console.log('✅ Transaction sent:', tx.hash);
                return { txHash: tx.hash, gasEstimate: estimatedGas };
            }

        } catch (error: any) {
            console.error('❌ handleOps failed:', this.extractErrorDetails(error));

            // Try to decode FailedOp error
            if (error.info?.error?.data && error.info.error.data.startsWith('0x')) {
                this.decodeFailedOpError(error.info.error.data);
            }

            throw new Error(`Failed to execute handleOps: ${error.message}`);
        }
    }

    /**
     * Estimate gas for handleOps
     */
    async estimateHandleOpsGas(
        userOps: UserOperation[],
        beneficiary: string
    ): Promise<bigint> {
        try {
            console.log('⛽ Estimating handleOps gas...');

            const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

            // Check for initCode UserOps
            const hasInitCode = userOps.some(op => op.initCode && op.initCode !== '0x');

            if (hasInitCode) {
                console.log('⚠️ Bundle contains initCode - using adjusted estimation');

                // Create adjusted UserOps
                const adjustedUserOps = userOps.map(op => {
                    if (op.initCode && op.initCode !== '0x') {
                        return sonicGas.adjustGasForInitCode(op);
                    }
                    return op;
                });

                const estimate = await entryPointWithSigner.handleOps.estimateGas(
                    adjustedUserOps,
                    beneficiary
                );

                // Add buffer
                const bufferedEstimate = sonicGas.addGasBuffer(estimate, 50);
                console.log(`✅ Adjusted gas estimate: ${estimate} → ${bufferedEstimate} (with 50% buffer)`);

                return bufferedEstimate;
            } else {
                const estimate = await entryPointWithSigner.handleOps.estimateGas(
                    userOps,
                    beneficiary
                );

                // Add buffer
                const bufferedEstimate = sonicGas.addGasBuffer(estimate, 30);
                console.log(`✅ Normal gas estimate: ${estimate} → ${bufferedEstimate} (with 30% buffer)`);

                return bufferedEstimate;
            }

        } catch (error: any) {
            console.error('❌ handleOps gas estimation failed:', error.message);

            // Return safe estimates
            const hasInitCode = userOps.some(op => op.initCode && op.initCode !== '0x');
            return sonicGas.estimateBundleGas(userOps, hasInitCode);
        }
    }

    /**
     * Get Sonic-compliant gas prices
     */
    async getSonicGasPrice(): Promise<{
        maxFeePerGas: string;
        maxPriorityFeePerGas: string;
    }> {
        if (!this.isSonicChain) {
            // For non-Sonic chains, use provider default
            const feeData = await this.provider.getFeeData();
            return {
                maxFeePerGas: (feeData.maxFeePerGas || 1000000000n).toString(),
                maxPriorityFeePerGas: (feeData.maxPriorityFeePerGas || 1000000000n).toString()
            };
        }

        // For Sonic chain
        return await sonicGas.calculateGasPrice(this.provider);
    }

    /**
     * Wait for transaction confirmation
     */
    async waitForTransaction(txHash: string, timeoutMs: number = 120000): Promise<ethers.TransactionReceipt | null> {
        console.log('⏳ Waiting for transaction:', txHash);

        try {
            const receipt = await this.provider.waitForTransaction(txHash, 1, timeoutMs);

            if (receipt) {
                console.log('✅ Transaction confirmed in block:', receipt.blockNumber);
                console.log('   Status:', receipt.status === 1 ? 'Success ✅' : 'Failed ❌');
                console.log('   Gas used:', receipt.gasUsed.toString());

                // Check for FailedOp events
                if (receipt.logs) {
                    const failedOpLogs = receipt.logs.filter(log =>
                        log.topics && log.topics[0] === ethers.id('FailedOp(uint256,string)')
                    );

                    if (failedOpLogs.length > 0) {
                        const iface = new ethers.Interface([
                            'event FailedOp(uint256 indexed opIndex, string reason)'
                        ]);
                        failedOpLogs.forEach(log => {
                            try {
                                const parsed = iface.parseLog(log);
                                console.log(`   ⚠️ FailedOp event: Index=${parsed?.args?.opIndex || 'unknown'}, Reason="${parsed?.args?.reason || 'unknown'}"`);
                            } catch (e) {}
                        });
                    }
                }
            }

            return receipt;
        } catch (error) {
            console.error('❌ Failed to wait for transaction:', error);
            return null;
        }
    }

    /**
     * Get transaction receipt
     */
    async getTransactionReceipt(txHash: string): Promise<ethers.TransactionReceipt | null> {
        try {
            return await this.provider.getTransactionReceipt(txHash);
        } catch (error) {
            console.error('Failed to get receipt:', error);
            return null;
        }
    }

    /**
     * Get current block number
     */
    async getBlockNumber(): Promise<number> {
        return await this.provider.getBlockNumber();
    }

    /**
     * Get current gas prices
     */
    async getGasPrice(): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
        console.warn('⚠️ getGasPrice() is deprecated. Use getSonicGasPrice() for Sonic-compliant prices.');

        if (this.isSonicChain) {
            const sonicPrice = await this.getSonicGasPrice();
            return {
                maxFeePerGas: BigInt(sonicPrice.maxFeePerGas),
                maxPriorityFeePerGas: BigInt(sonicPrice.maxPriorityFeePerGas)
            };
        }

        const feeData = await this.provider.getFeeData();
        return {
            maxFeePerGas: feeData.maxFeePerGas || 0n,
            maxPriorityFeePerGas: feeData.maxPriorityFeePerGas || 0n
        };
    }

    /**
     * Estimate gas for a UserOperation
     */
    async estimateUserOperationGas(userOp: UserOperation): Promise<{
        preVerificationGas: string;
        verificationGasLimit: string;
        callGasLimit: string;
    }> {
        console.log('⛽ Estimating UserOperation gas...');

        try {
            // Use Sonic gas calculator
            const gasEstimate = sonicGas.calculateUserOpGas(userOp);

            console.log('✅ Sonic Gas Estimate:', {
                preVerificationGas: gasEstimate.preVerificationGas,
                verificationGasLimit: gasEstimate.verificationGasLimit,
                callGasLimit: gasEstimate.callGasLimit
            });

            return gasEstimate;

        } catch (error: any) {
            console.error('❌ Gas estimation failed:', error);

            // Safe fallback
            const hasInitCode = userOp.initCode && userOp.initCode !== '0x';
            const sonicConfig = this.chainManager.getSonicTestnet();

            if (hasInitCode && sonicConfig.gasLimits) {
                return {
                    preVerificationGas: sonicConfig.gasLimits.deploymentGas.preVerificationGasExtra.toString(),
                    verificationGasLimit: sonicConfig.gasLimits.deploymentGas.verificationGasExtra.toString(),
                    callGasLimit: sonicConfig.gasLimits.deploymentGas.callGasExtra.toString()
                };
            } else {
                return {
                    preVerificationGas: '75743',
                    verificationGasLimit: '227229',
                    callGasLimit: '4000000'
                };
            }
        }
    }

    /**
     * Get contract code
     */
    async getCode(address: string): Promise<string> {
        try {
            return await this.provider.getCode(address);
        } catch (error: any) {
            console.error(`Failed to get code for ${address}:`, error.message);
            return '0x';
        }
    }

    /**
     * Extract error details
     */
    private extractErrorDetails(error: any): string {
        if (!error) return 'Unknown error';

        let details = `Message: ${error.message || error.shortMessage || 'No message'}`;

        if (error.code) details += `\nCode: ${error.code}`;
        if (error.info?.error?.message) details += `\nInfo: ${error.info.error.message}`;
        if (error.data) details += `\nData: ${error.data.substring(0, 100)}...`;

        return details;
    }

    /**
     * Decode FailedOp error
     */
    private decodeFailedOpError(errorData: string): void {
        try {
            const iface = new ethers.Interface([
                'error FailedOp(uint256 opIndex, string reason)'
            ]);

            const decoded = iface.parseError(errorData);
            if (decoded?.args?.[0] && decoded?.args?.[1]) {
                console.log(`🔍 Decoded FailedOp: Index=${decoded.args[0]}, Reason="${decoded.args[1]}"`);

                // Provide helpful suggestions
                switch (decoded.args[1]) {
                    case 'AA24 signature error':
                        console.log('💡 Suggestion: Smart account rejected signature (owner mismatch)');
                        break;
                    case 'AA21 didntPayPrefund':
                        console.log('💡 Suggestion: Account needs ETH deposit in EntryPoint');
                        break;
                    case 'AA23 reverted':
                        console.log('💡 Suggestion: Account execution reverted - check callData');
                        break;
                    case 'AA25 paymasterExpired':
                        console.log('💡 Suggestion: Paymaster validation window expired');
                        break;
                    case 'AA27 paymasterReverted':
                        console.log('💡 Suggestion: Paymaster validation reverted');
                        break;
                    default:
                        console.log('💡 Suggestion: Check gas limits and contract states');
                }
            }
        } catch (e) {
            console.log('Could not decode error data');
        }
    }

    /**
     * Get provider
     */
    getProvider(): ethers.JsonRpcProvider {
        return this.provider;
    }

    /**
     * Get EntryPoint info
     */
    async getEntryPointInfo(): Promise<any> {
        try {
            const code = await this.provider.getCode(this.entryPointContract.target);

            return {
                address: this.entryPointContract.target,
                codeLength: (code.length - 2) / 2,
                isContract: code !== '0x'
            };
        } catch (error: any) {
            return { error: error.message || String(error) };
        }
    }

    /**
     * Get entry point address
     */
    getEntryPointAddress(): string {
        return typeof this.entryPointContract.target === 'string'
            ? this.entryPointContract.target
            : this.entryPointContract.target.toString();
    }

    /**
     * Send transaction with Sonic gas
     */
    async sendTransaction(tx: any): Promise<any> {
        try {
            console.log('📤 Sending transaction...', {
                to: tx.to,
                gasLimit: tx.gasLimit?.toString(),
                chainId: tx.chainId
            });

            // Get Sonic gas price
            const gasPrice = await this.getSonicGasPrice();

            // Use the signer to send transaction
            const txResponse = await this.signer.sendTransaction({
                to: tx.to,
                data: tx.data,
                gasLimit: tx.gasLimit,
                maxFeePerGas: gasPrice.maxFeePerGas,
                maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas,
                chainId: tx.chainId || this.chainId
            });

            console.log('✅ Transaction sent with Sonic gas:', txResponse.hash);
            console.log(`   Gas Price: ${sonicGas.formatGasForLogging(BigInt(gasPrice.maxFeePerGas))}`);

            return txResponse;
        } catch (error: any) {
            console.error('❌ Failed to send transaction:', error);
            throw new Error(`Transaction failed: ${error.message}`);
        }
    }

    /**
     * Get entry point ABI
     */
    getEntryPointAbi(): any[] {
        // Return EntryPoint ABI from the JSON file
        const EntryPointABI = require('../abis/EntryPoint.json');
        return Array.isArray(EntryPointABI) ? EntryPointABI :
               (EntryPointABI as any).abi ? (EntryPointABI as any).abi : [];
    }

    /**
     * Encode function call
     */
    encodeFunctionCall(functionName: string, params: any[], abi: any[]): string {
        const iface = new ethers.Interface(abi);
        return iface.encodeFunctionData(functionName, params);
    }

    /**
     * Get chain ID
     */
    getChainId(): number {
        return this.chainId;
    }

    /**
     * Get bundler address
     */
    async getBundlerAddress(): Promise<string> {
        return await this.signer.getAddress();
    }

    /**
     * Validate UserOperation gas for Sonic
     */
    async validateUserOpGas(userOp: UserOperation): Promise<{
        valid: boolean;
        issues: string[];
        suggestions: string[];
    }> {
        if (!this.isSonicChain) {
            return { valid: true, issues: [], suggestions: [] };
        }

        const validation = sonicGas.validateSonicGasPrice(
            BigInt(userOp.maxFeePerGas),
            BigInt(userOp.maxPriorityFeePerGas)
        );

        const issues: string[] = validation.errors;
        const suggestions: string[] = [];

        // Additional Sonic-specific validations
        if (BigInt(userOp.callGasLimit) < 1000000n) {
            issues.push(`callGasLimit ${userOp.callGasLimit} too low for Sonic (minimum 1M)`);
            suggestions.push('Increase callGasLimit to at least 3000000 (3M)');
        }

        if (BigInt(userOp.verificationGasLimit) < 1000000n) {
            issues.push(`verificationGasLimit ${userOp.verificationGasLimit} too low for Sonic`);
            suggestions.push('Increase verificationGasLimit to at least 2000000 (2M)');
        }

        // Check min gas price
        const minGas = sonicGas.getFallbackGasPrice();
        if (BigInt(userOp.maxFeePerGas) < BigInt(minGas.maxFeePerGas)) {
            issues.push(`maxFeePerGas ${userOp.maxFeePerGas} < Sonic minimum ${minGas.maxFeePerGas}`);
            suggestions.push(`Set maxFeePerGas to at least ${minGas.maxFeePerGas} (55 gwei + 1 wei)`);
        }

        return {
            valid: issues.length === 0,
            issues,
            suggestions
        };
    }

    /**
     * ✅ REMOVED: Local signature verification
     * Bundler should NOT validate smart account signatures locally
     * Only EntryPoint via simulateValidation should validate signatures
     * 
     * NOTE: This method is intentionally removed for ERC-4337 compliance
     */
    // verifySignatureLocally() method has been removed

    /**
     * Debug function to check smart account owner (for debugging only)
     */
    async debugGetSmartAccountOwner(smartAccountAddress: string): Promise<{
        owner: string | null;
        error?: string;
    }> {
        try {
            // Try to call owner() function on smart account
            const abi = ['function owner() view returns (address)'];
            const contract = new ethers.Contract(smartAccountAddress, abi, this.provider);
            const owner = await contract.owner();
            return { owner };
        } catch (error: any) {
            return {
                owner: null,
                error: `Failed to get owner: ${error.message}`
            };
        }
    }

    /**
     * Debug function to verify signature (for debugging only)
     */
    async debugVerifySignature(
        userOpHash: string,
        signature: string
    ): Promise<{
        recovered: string;
        isValidFormat: boolean;
    }> {
        // FOR DEBUGGING ONLY - not used in production validation
        console.warn('⚠️ DEBUG ONLY: Local signature verification');
        
        try {
            const recovered = ethers.recoverAddress(userOpHash, signature);
            return {
                recovered,
                isValidFormat: true
            };
        } catch (error: any) {
            return {
                recovered: '0x0',
                isValidFormat: false
            };
        }
    }
}
