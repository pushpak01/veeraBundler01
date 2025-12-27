import { ethers, Contract, Wallet } from 'ethers';
import EntryPointABI from '../abis/EntryPoint.json';
import { UserOperation } from '../types/index';

export class BlockchainService {
    private provider: ethers.JsonRpcProvider;
    private entryPointContract: Contract;
    private signer: Wallet;
    public chainId: number;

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
    }

    /**
     * ✅ FIXED: Properly handles ValidationResult error
     */
    async simulateValidation(userOp: UserOperation): Promise<{
        success: boolean;
        error?: string;
        data?: any;
    }> {
        console.log('🧪 Starting simulateValidation...');

        try {
            const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

            // ⚠️ simulateValidation in EntryPoint v0.6 ALWAYS reverts with ValidationResult
            await entryPointWithSigner.simulateValidation.staticCall(userOp);

            console.log('✅ simulateValidation succeeded without ValidationResult');
            return {
                success: true,
                data: {
                    message: 'Validation passed without ValidationResult error'
                }
            };

        } catch (error: any) {
            console.log('🔍 simulateValidation caught error (expected in v0.6):', {
                name: error.name,
                revertName: error.revert?.name,
                shortMessage: error.shortMessage,
                hasRevertArgs: !!error.revert?.args
            });

            // Check if it's a ValidationResult
            if (error.revert?.name === 'ValidationResult') {
                const validationData = error.revert.args;

                if (validationData.length >= 1 && validationData[0]) {
                    const returnInfo = validationData[0];
                    const success = returnInfo[2]; // returnInfo.success is at index 2

                    console.log('🔍 ValidationResult analysis:', {
                        success: success,
                        prefund: returnInfo[1]?.toString() || 'unknown',
                        preOpGas: returnInfo[0]?.toString() || 'unknown'
                    });

                    if (success === true) {
                        console.log('✅ ValidationResult indicates SUCCESS');
                        return {
                            success: true,
                            data: {
                                returnInfo: validationData[0],
                                senderInfo: validationData[1],
                                factoryInfo: validationData[2],
                                paymasterInfo: validationData[3]
                            }
                        };
                    } else {
                        console.log('❌ ValidationResult indicates FAILURE');
                        return {
                            success: false,
                            error: 'ValidationResult indicates failure',
                            data: validationData
                        };
                    }
                }
            }

            console.error('❌ Real validation error:', error.message);
            return {
                success: false,
                error: error.shortMessage || error.message,
                data: error
            };
        }
    }

    /**
     * Get UserOperation hash from EntryPoint
     */
    async getUserOpHash(userOp: UserOperation): Promise<string> {
        try {
            console.log('🔗 Getting UserOp hash...');
            const hash = await this.entryPointContract.getUserOpHash.staticCall(userOp);
            console.log('✅ UserOp hash:', hash);
            return hash;
        } catch (error: any) {
            console.error('❌ Failed to get UserOp hash:', error);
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
            console.error('⚠️ Failed to get nonce, returning 0:', error);
            return '0x0';
        }
    }

    /**
     * ✅ CRITICAL FIX: Enhanced handleOps with initCode support
     */
    async handleOps(
        userOps: UserOperation[],
        beneficiary: string
    ): Promise<{ txHash: string; gasEstimate: bigint }> {
        console.log(`🚀 Executing handleOps for ${userOps.length} UserOperation(s)...`);

        const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

        try {
            // 🔧 NEW: Check for initCode UserOps and adjust gas
            const userOpsWithInitCode = userOps.filter(op =>
                op.initCode && op.initCode !== '0x'
            );

            if (userOpsWithInitCode.length > 0) {
                console.log(`⚠️ Bundle contains ${userOpsWithInitCode.length} UserOps with initCode`);
                console.log('Increasing gas limits for account deployment...');

                // Create a copy with adjusted gas for estimation
                const adjustedUserOps = [...userOps].map(op => {
                    if (op.initCode && op.initCode !== '0x') {
                        console.log(`  Adjusting gas for ${op.sender} (initCode: ${op.initCode.length} bytes)`);

                        // Increase gas limits for deployment
                        const currentCallGas = BigInt(op.callGasLimit || '0xF4240');
                        const currentVerificationGas = BigInt(op.verificationGasLimit || '0xF4240');
                        const currentPreVerificationGas = BigInt(op.preVerificationGas || '0x186A0');

                        // 🔧 CRITICAL: Account creation needs EXTRA gas
                        const DEPLOYMENT_EXTRA_GAS = 1500000n; // 1.5M extra for factory + init

                        return {
                            ...op,
                            callGasLimit: (currentCallGas + DEPLOYMENT_EXTRA_GAS).toString(),
                            verificationGasLimit: (currentVerificationGas + 1000000n).toString(),
                            preVerificationGas: (currentPreVerificationGas + 500000n).toString()
                        };
                    }
                    return op;
                });

                // Estimate gas with adjusted values
                console.log('⛽ Estimating gas for bundle with initCode...');
                try {
                    const gasEstimate = await entryPointWithSigner.handleOps.estimateGas(
                        adjustedUserOps,
                        beneficiary
                    );

                    const gasLimit = gasEstimate * 150n / 100n; // 50% buffer for safety
                    const feeData = await this.provider.getFeeData();

                    console.log('📊 Gas estimate with initCode:', {
                        estimate: gasEstimate.toString(),
                        limit: gasLimit.toString(),
                        extraBuffer: '50%'
                    });

                    // Execute with adjusted UserOps
                    console.log('⚡ Sending transaction with adjusted gas...');
                    const tx = await entryPointWithSigner.handleOps(adjustedUserOps, beneficiary, {
                        gasLimit: gasLimit,
                        maxFeePerGas: feeData.maxFeePerGas || undefined,
                        maxPriorityFeePerGas: feeData.maxPriorityFeePerGas || undefined
                    });

                    console.log('✅ Transaction sent with initCode support:', tx.hash);
                    return { txHash: tx.hash, gasEstimate };

                } catch (estimateError: any) {
                    console.error('❌ Gas estimation with initCode failed:', estimateError.message);

                    // Fallback: Use original UserOps with VERY high gas limit
                    console.log('⚠️ Falling back to high gas limit...');
                    return this.executeWithHighGas(userOps, beneficiary, entryPointWithSigner);
                }

            } else {
                // No initCode - normal execution
                console.log('⛽ Estimating gas for normal bundle...');
                const gasEstimate = await entryPointWithSigner.handleOps.estimateGas(
                    userOps,
                    beneficiary
                );

                const gasLimit = gasEstimate * 120n / 100n; // 20% buffer
                const feeData = await this.provider.getFeeData();

                console.log('📊 Gas info:', {
                    estimate: gasEstimate.toString(),
                    limit: gasLimit.toString()
                });

                console.log('⚡ Sending transaction...');
                const tx = await entryPointWithSigner.handleOps(userOps, beneficiary, {
                    gasLimit: gasLimit,
                    maxFeePerGas: feeData.maxFeePerGas || undefined,
                    maxPriorityFeePerGas: feeData.maxPriorityFeePerGas || undefined
                });

                console.log('✅ Transaction sent:', tx.hash);
                return { txHash: tx.hash, gasEstimate };
            }

        } catch (error: any) {
            console.error('❌ handleOps failed:', this.extractErrorDetails(error));

            // 🔧 NEW: Try to decode FailedOp error
            if (error.info?.error?.data && error.info.error.data.startsWith('0x')) {
                this.decodeFailedOpError(error.info.error.data);
            }

            throw new Error(`Failed to execute handleOps: ${error.message}`);
        }
    }

    /**
     * ✅ NEW: Execute with high gas limit (emergency fallback)
     */
    private async executeWithHighGas(
        userOps: UserOperation[],
        beneficiary: string,
        entryPointWithSigner: Contract
    ): Promise<{ txHash: string; gasEstimate: bigint }> {
        const FIXED_HIGH_GAS = 10000000n; // 10M gas for deployment

        const feeData = await this.provider.getFeeData();

        console.log('🚨 Using emergency high gas limit:', FIXED_HIGH_GAS.toString());

        const tx = await entryPointWithSigner.handleOps(userOps, beneficiary, {
            gasLimit: FIXED_HIGH_GAS,
            maxFeePerGas: feeData.maxFeePerGas || undefined,
            maxPriorityFeePerGas: feeData.maxPriorityFeePerGas || undefined
        });

        console.log('✅ Emergency transaction sent:', tx.hash);
        return { txHash: tx.hash, gasEstimate: FIXED_HIGH_GAS };
    }

    /**
     * ✅ NEW: Estimate gas for handleOps (used by BundleExecutor)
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

                // Create adjusted UserOps with higher gas for estimation
                const adjustedUserOps = userOps.map(op => {
                    if (op.initCode && op.initCode !== '0x') {
                        const currentCallGas = BigInt(op.callGasLimit || '0xF4240');
                        const currentVerificationGas = BigInt(op.verificationGasLimit || '0xF4240');

                        return {
                            ...op,
                            callGasLimit: (currentCallGas + 1000000n).toString(),
                            verificationGasLimit: (currentVerificationGas + 800000n).toString()
                        };
                    }
                    return op;
                });

                const estimate = await entryPointWithSigner.handleOps.estimateGas(
                    adjustedUserOps,
                    beneficiary
                );

                // Add 50% buffer for initCode
                const bufferedEstimate = estimate * 150n / 100n;
                console.log(`✅ Adjusted gas estimate: ${estimate} → ${bufferedEstimate} (with 50% buffer)`);

                return bufferedEstimate;
            } else {
                const estimate = await entryPointWithSigner.handleOps.estimateGas(
                    userOps,
                    beneficiary
                );

                // Add 20% buffer for normal ops
                const bufferedEstimate = estimate * 120n / 100n;
                console.log(`✅ Normal gas estimate: ${estimate} → ${bufferedEstimate} (with 20% buffer)`);

                return bufferedEstimate;
            }

        } catch (error: any) {
            console.error('❌ handleOps gas estimation failed:', error.message);

            // Return safe high estimate for initCode
            const hasInitCode = userOps.some(op => op.initCode && op.initCode !== '0x');

            if (hasInitCode) {
                console.log('⚠️ Returning safe high estimate for initCode: 8,000,000 gas');
                return 8000000n;
            } else {
                console.log('⚠️ Returning safe estimate: 3,000,000 gas');
                return 3000000n;
            }
        }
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
            const hasInitCode = userOp.initCode && userOp.initCode !== '0x';
            const hasPaymaster = userOp.paymasterAndData && userOp.paymasterAndData !== '0x';

            let verificationGas = '0x2DC6C0'; // 3,000,000 default
            let preVerificationGas = '0x1E8480'; // 2,000,000 default
            let callGasLimit = userOp.callGasLimit || '0xF4240'; // 1,000,000 default

            // 🔧 ADJUST FOR INITCODE
            if (hasInitCode) {
                console.log('⚠️ UserOp has initCode - increasing gas limits');
                verificationGas = '0x4C4B40'; // 5,000,000 (higher for account creation)
                preVerificationGas = '0x2DC6C0'; // 3,000,000
                callGasLimit = '0x3D0900'; // 4,000,000
            } else if (!hasPaymaster) {
                // Simple execution
                verificationGas = '0xF4240'; // 1,000,000
                preVerificationGas = '0x186A0'; // 100,000
            }

            return {
                preVerificationGas: preVerificationGas,
                verificationGasLimit: verificationGas,
                callGasLimit: callGasLimit
            };

        } catch (error: any) {
            console.error('❌ Gas estimation failed:', error);

            // Safe fallback with initCode consideration
            const hasInitCode = userOp.initCode && userOp.initCode !== '0x';

            return {
                preVerificationGas: hasInitCode ? '0x2DC6C0' : '0x186A0',
                verificationGasLimit: hasInitCode ? '0x4C4B40' : '0xF4240',
                callGasLimit: hasInitCode ? '0x3D0900' : '0xF4240'
            };
        }
    }

    /**
     * ✅ NEW: Get contract code
     */
    async getCode(address: string): Promise<string> {
        try {
            return await this.provider.getCode(address);
        } catch (error) {
            console.error(`Failed to get code for ${address}:`, error);
            return '0x';
        }
    }

    /**
     * ✅ NEW: Extract error details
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
     * ✅ NEW: Decode FailedOp error
     */
    private decodeFailedOpError(errorData: string): void {
        try {
            const iface = new ethers.Interface([
                'error FailedOp(uint256 opIndex, string reason)'
            ]);

            const decoded = iface.parseError(errorData);
            if (decoded?.args?.[0] && decoded?.args?.[1]) {
                console.log(`🔍 Decoded FailedOp: Index=${decoded.args[0]}, Reason="${decoded.args[1]}"`);

                // Provide helpful suggestions based on error
                switch (decoded.args[1]) {
                    case 'AA24 signature error':
                        console.log('💡 Suggestion: Check UserOp signature and hash calculation');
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
     * ✅ NEW: Debug helper to test ValidationResult parsing
     */
    async debugValidation(userOp: UserOperation): Promise<any> {
        console.log('🐛 DEBUG: Testing validation...');

        try {
            const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;
            await entryPointWithSigner.simulateValidation.staticCall(userOp);

            return {
                type: 'No error (unexpected)',
                result: 'simulateValidation succeeded without error'
            };

        } catch (error: any) {
            return {
                error: error,
                revertName: error.revert?.name,
                hasData: !!error.data
            };
        }
    }

    /**
     * ✅ NEW: Get EntryPoint info
     */
    async getEntryPointInfo(): Promise<any> {
        try {
            const code = await this.provider.getCode(this.entryPointContract.target);

            return {
                address: this.entryPointContract.target,
                codeLength: (code.length - 2) / 2,
                isContract: code !== '0x'
            };
        } catch (error) {
            return { error: (error as any)?.message || String(error) };
        }
    }

    /**
     * ✅ NEW: Get entry point address
     */
    getEntryPointAddress(): string {
        return this.entryPointContract.target as string;
    }

    /**
     * ✅ NEW: Send transaction
     */
    async sendTransaction(tx: any): Promise<any> {
        try {
            console.log('📤 Sending transaction...', {
                to: tx.to,
                gasLimit: tx.gasLimit?.toString(),
                chainId: tx.chainId
            });

            // Use the signer to send transaction
            const txResponse = await this.signer.sendTransaction({
                to: tx.to,
                data: tx.data,
                gasLimit: tx.gasLimit,
                chainId: tx.chainId
            });

            console.log('✅ Transaction sent:', txResponse.hash);
            return txResponse;
        } catch (error: any) {
            console.error('❌ Failed to send transaction:', error);
            throw new Error(`Transaction failed: ${error.message}`);
        }
    }

    /**
     * ✅ NEW: Get entry point ABI
     */
    getEntryPointAbi(): any[] {
        // Return EntryPoint ABI from the JSON file
        const EntryPointABI = require('../abis/EntryPoint.json');
        return Array.isArray(EntryPointABI) ? EntryPointABI :
               (EntryPointABI as any).abi ? (EntryPointABI as any).abi : [];
    }

    /**
     * ✅ NEW: Encode function call
     */
    encodeFunctionCall(functionName: string, params: any[], abi: any[]): string {
        const iface = new ethers.Interface(abi);
        return iface.encodeFunctionData(functionName, params);
    }

    /**
     * ✅ NEW: Get chain ID
     */
    getChainId(): number {
        return this.chainId;
    }

    /**
     * ✅ NEW: Get bundler address
     */
    async getBundlerAddress(): Promise<string> {
        return await this.signer.getAddress();
    }
}
