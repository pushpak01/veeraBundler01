import { ethers, Contract, Wallet } from 'ethers';
import { UserOperation } from '../types/index';
import { sonicGas } from '../gas/SonicGasCalculator';
import { ChainManager } from '../config/chains';

// Import the ABI directly
const EntryPointABI = [
  // Core functions
  "function handleOps(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature)[] ops, address beneficiary) external",
  "function simulateHandleOp(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature) op, address target, bytes targetCallData) external returns (tuple(uint256 preOpGas, uint256 prefund, bool sigFailed, uint48 validAfter, uint48 validUntil, bytes paymasterContext) validationData, tuple(address aggregator, uint256 staked) aggregatorInfo)",
  "function simulateValidation(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature) userOp) external returns (tuple(uint256 preOpGas, uint256 prefund, bool sigFailed, uint48 validAfter, uint48 validUntil, bytes paymasterContext) validationData)",
  "function getUserOpHash(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature) userOp) external view returns (bytes32)",
  "function getNonce(address sender, uint192 key) external view returns (uint256 nonce)",
  "function depositTo(address account) external payable",
  "function getDepositInfo(address account) external view returns (tuple(uint112 deposit, bool staked, uint112 stake, uint32 unstakeDelaySec, uint48 withdrawTime) info)",
  
  // Events
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
  "event UserOperationRevertReason(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)",
  "event Deposited(address indexed account, uint256 totalDeposit)",
  "event Withdrawn(address indexed account, address withdrawAddress, uint256 amount)",
  "event StakeLocked(address indexed account, uint256 totalStaked, uint256 unstakeDelaySec)",
  "event StakeUnlocked(address indexed account, uint256 withdrawTime)",
  "event StakeWithdrawn(address indexed account, address withdrawAddress, uint256 amount)",
  
  // Errors
  "error FailedOp(uint256 opIndex, string reason)",
  "error SenderAddressResult(address sender)",
  "error ValidationResult(tuple(uint256 preOpGas, uint256 prefund, bool sigFailed, uint48 validAfter, uint48 validUntil, bytes paymasterContext) returnInfo, tuple(address aggregator, uint256 staked) senderInfo, tuple(uint256 preOpGas, uint256 prefund, bool sigFailed, uint48 validAfter, uint48 validUntil, bytes paymasterContext) factoryInfo, tuple(uint256 preOpGas, uint256 prefund, bool sigFailed, uint48 validAfter, uint48 validUntil, bytes paymasterContext) paymasterInfo)"
];

export class BlockchainService {
    private provider: ethers.JsonRpcProvider;
    private entryPointContract: Contract;
    private signer: Wallet;
    public chainId: number;
    private chainManager: ChainManager;
    private isSonicChain: boolean;
    private entryPointVersion: string;

    constructor(
        rpcUrl: string,
        entryPointAddress: string,
        privateKey: string
    ) {
        this.provider = new ethers.JsonRpcProvider(rpcUrl);
        this.chainManager = ChainManager.getInstance();
        this.chainId = 14601;
        this.isSonicChain = this.chainId === 14601;
        this.entryPointVersion = this.isSonicChain ? 'sonic-custom' : 'v0.8.0';

        console.log('🔥 BlockchainService Initializing...');
        console.log(`   Chain ID: ${this.chainId}`);
        console.log(`   RPC URL: ${rpcUrl}`);
        console.log(`   EntryPoint: ${entryPointAddress}`);
        console.log(`   EntryPoint Version: ${this.entryPointVersion}`);

        try {
            this.entryPointContract = new Contract(
                entryPointAddress,
                EntryPointABI,
                this.provider
            );
            console.log('✅ EntryPoint contract connected successfully');
        } catch (error: any) {
            console.error('❌ Failed to connect to EntryPoint:', error.message);
            throw new Error(`Failed to initialize EntryPoint: ${error.message}`);
        }

        this.signer = new Wallet(privateKey, this.provider);
        console.log(`💰 Bundler Address: ${this.signer.address}`);
    }

    async simulateValidation(userOp: UserOperation): Promise<{
        success: boolean;
        error?: string;
        data?: any;
    }> {
        console.log('\n🧪 Starting EntryPoint validation...');
        console.log('   Sender:', userOp.sender);
        console.log('   Using EntryPoint interface');

        try {
            const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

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

            // Try simulateHandleOp for v0.8.0
            try {
                console.log('   Trying simulateHandleOp (v0.8.0)...');
                const result = await (entryPointWithSigner as any).simulateHandleOp.staticCall(
                    userOpTuple,
                    ethers.ZeroAddress,
                    "0x"
                );

                console.log('✅ simulateHandleOp succeeded');
                
                if (result && result.length >= 1) {
                    const validationResult = result[0];
                    const sigFailed = validationResult.sigFailed || false;
                    
                    console.log('📊 Validation Result:', {
                        preOpGas: validationResult.preOpGas?.toString() || '0',
                        prefund: validationResult.prefund?.toString() || '0',
                        sigFailed: sigFailed ? '❌ YES' : '✅ NO'
                    });

                    if (sigFailed) {
                        return {
                            success: false,
                            error: 'AA24 signature error',
                            data: {
                                errorCode: 'AA24',
                                sigFailed: true,
                                preOpGas: validationResult.preOpGas?.toString() || '0',
                                prefund: validationResult.prefund?.toString() || '0'
                            }
                        };
                    } else {
                        return {
                            success: true,
                            data: {
                                sigFailed: false,
                                preOpGas: validationResult.preOpGas?.toString() || '0',
                                prefund: validationResult.prefund?.toString() || '0'
                            }
                        };
                    }
                }
            } catch (simulateError: any) {
                console.log('⚠️ simulateHandleOp failed, trying simulateValidation...');
                
                // Try simulateValidation for backward compatibility
                try {
                    console.log('   Trying simulateValidation (v0.6.0)...');
                    await (entryPointWithSigner as any).simulateValidation.staticCall(userOpTuple);
                    
                    console.log('✅ simulateValidation succeeded (v0.6.0 style)');
                    return {
                        success: true,
                        data: { note: 'simulateValidation succeeded (v0.6.0 style)' }
                    };
                } catch (validationError: any) {
                    console.log('❌ Both validation methods failed');
                    
                    // Try to parse ValidationResult error
                    if (validationError.revert?.name === 'ValidationResult') {
                        try {
                            const validationData = validationError.revert.args;
                            if (validationData && validationData.length >= 1) {
                                const returnInfo = validationData[0];
                                if (returnInfo && Array.isArray(returnInfo) && returnInfo.length >= 3) {
                                    const preOpGas = returnInfo[0]?.toString() || '0';
                                    const prefund = returnInfo[1]?.toString() || '0';
                                    const sigFailed = returnInfo[2] === true;

                                    console.log('📊 ValidationResult from revert:', {
                                        preOpGas,
                                        prefund,
                                        sigFailed: sigFailed ? '❌ YES' : '✅ NO'
                                    });

                                    if (sigFailed) {
                                        return {
                                            success: false,
                                            error: 'AA24 signature error',
                                            data: {
                                                errorCode: 'AA24',
                                                sigFailed: true,
                                                preOpGas,
                                                prefund
                                            }
                                        };
                                    } else {
                                        return {
                                            success: true,
                                            data: {
                                                sigFailed: false,
                                                preOpGas,
                                                prefund
                                            }
                                        };
                                    }
                                }
                            }
                        } catch (parseError) {
                            console.error('Failed to parse ValidationResult:', parseError);
                        }
                    }
                    
                    return {
                        success: false,
                        error: 'EntryPoint validation failed',
                        data: {
                            originalError: validationError.shortMessage || validationError.message,
                            revertName: validationError.revert?.name
                        }
                    };
                }
            }

            return {
                success: false,
                error: 'Invalid validation result format'
            };

        } catch (error: any) {
            console.error('❌ EntryPoint validation error:', error.message);
            
            return {
                success: false,
                error: `Validation error: ${error.message}`,
                data: {
                    originalError: error.shortMessage || error.message
                }
            };
        }
    }

    async getUserOpHash(userOp: UserOperation): Promise<string> {
        try {
            console.log('🔗 Getting UserOp hash...');

            const userOpForHash = { ...userOp, signature: "0x" };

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

            const hash = await (this.entryPointContract as any).getUserOpHash.staticCall(userOpTuple);
            console.log('✅ UserOp hash:', hash);
            return hash;

        } catch (error: any) {
            console.error('❌ Failed to get UserOp hash:', error.message);
            throw new Error(`Failed to compute hash: ${error.message}`);
        }
    }

    async getNonce(sender: string, key: number = 0): Promise<string> {
        try {
            const nonce = await (this.entryPointContract as any).getNonce(sender, key);
            console.log(`📝 Nonce for ${sender}:`, nonce);
            return nonce;
        } catch (error: any) {
            console.error('⚠️ Failed to get nonce, returning 0:', error.message);
            return '0x0';
        }
    }

    async handleOps(
        userOps: UserOperation[],
        beneficiary: string,
        gasLimit?: string
    ): Promise<{ txHash: string; gasEstimate: bigint }> {
        console.log(`🚀 Executing handleOps for ${userOps.length} UserOperation(s)...`);

        const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

        try {
            const userOpsWithInitCode = userOps.filter(op =>
                op.initCode && op.initCode !== '0x'
            );

            const gasPrice = await sonicGas.calculateGasPrice(this.provider);

            if (this.isSonicChain) {
                console.log('🔍 Validating Sonic gas prices...');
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
                
                const adjustedUserOps = [...userOps].map(op => {
                    if (op.initCode && op.initCode !== '0x') {
                        console.log(`  Adjusting gas for ${op.sender}`);
                        return sonicGas.adjustGasForInitCode(op);
                    }
                    return op;
                });

                estimatedGas = sonicGas.estimateBundleGas(adjustedUserOps, true);
                const gasLimitWithBuffer = sonicGas.addGasBuffer(estimatedGas, 50);

                console.log('📊 Deployment Bundle Gas Info:', {
                    estimate: estimatedGas.toString(),
                    limit: gasLimitWithBuffer.toString(),
                    gasPrice: `${sonicGas.formatGasForLogging(BigInt(gasPrice.maxFeePerGas))}`
                });

                const tx = await (entryPointWithSigner as any).handleOps(adjustedUserOps, beneficiary, {
                    gasLimit: gasLimitWithBuffer,
                    maxFeePerGas: gasPrice.maxFeePerGas,
                    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas
                });

                console.log('✅ Transaction sent:', tx.hash);
                return { txHash: tx.hash, gasEstimate: estimatedGas };

            } else {
                estimatedGas = sonicGas.estimateBundleGas(userOps, false);
                const gasLimitWithBuffer = gasLimit
                    ? BigInt(gasLimit)
                    : sonicGas.addGasBuffer(estimatedGas, 30);

                console.log('📊 Normal Bundle Gas Info:', {
                    estimate: estimatedGas.toString(),
                    limit: gasLimitWithBuffer.toString(),
                    gasPrice: `${sonicGas.formatGasForLogging(BigInt(gasPrice.maxFeePerGas))}`
                });

                const tx = await (entryPointWithSigner as any).handleOps(userOps, beneficiary, {
                    gasLimit: gasLimitWithBuffer,
                    maxFeePerGas: gasPrice.maxFeePerGas,
                    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas
                });

                console.log('✅ Transaction sent:', tx.hash);
                return { txHash: tx.hash, gasEstimate: estimatedGas };
            }

        } catch (error: any) {
            console.error('❌ handleOps failed:', this.extractErrorDetails(error));

            if (error.info?.error?.data && error.info.error.data.startsWith('0x')) {
                this.decodeFailedOpError(error.info.error.data);
            }

            throw new Error(`Failed to execute handleOps: ${error.message}`);
        }
    }

    async estimateHandleOpsGas(
        userOps: UserOperation[],
        beneficiary: string
    ): Promise<bigint> {
        try {
            console.log('⛽ Estimating handleOps gas...');

            const entryPointWithSigner = this.entryPointContract.connect(this.signer) as Contract;

            const hasInitCode = userOps.some(op => op.initCode && op.initCode !== '0x');

            if (hasInitCode) {
                console.log('⚠️ Bundle contains initCode - using adjusted estimation');

                const adjustedUserOps = userOps.map(op => {
                    if (op.initCode && op.initCode !== '0x') {
                        return sonicGas.adjustGasForInitCode(op);
                    }
                    return op;
                });

                const estimate = await (entryPointWithSigner as any).handleOps.estimateGas(
                    adjustedUserOps,
                    beneficiary
                );

                const bufferedEstimate = sonicGas.addGasBuffer(estimate, 50);
                console.log(`✅ Adjusted gas estimate: ${estimate} → ${bufferedEstimate} (with 50% buffer)`);

                return bufferedEstimate;
            } else {
                const estimate = await (entryPointWithSigner as any).handleOps.estimateGas(
                    userOps,
                    beneficiary
                );

                const bufferedEstimate = sonicGas.addGasBuffer(estimate, 30);
                console.log(`✅ Normal gas estimate: ${estimate} → ${bufferedEstimate} (with 30% buffer)`);

                return bufferedEstimate;
            }

        } catch (error: any) {
            console.error('❌ handleOps gas estimation failed:', error.message);

            const hasInitCode = userOps.some(op => op.initCode && op.initCode !== '0x');
            return sonicGas.estimateBundleGas(userOps, hasInitCode);
        }
    }

    async getSonicGasPrice(): Promise<{
        maxFeePerGas: string;
        maxPriorityFeePerGas: string;
    }> {
        if (!this.isSonicChain) {
            const feeData = await this.provider.getFeeData();
            return {
                maxFeePerGas: (feeData.maxFeePerGas || 1000000000n).toString(),
                maxPriorityFeePerGas: (feeData.maxPriorityFeePerGas || 1000000000n).toString()
            };
        }

        return await sonicGas.calculateGasPrice(this.provider);
    }

    async waitForTransaction(txHash: string, timeoutMs: number = 120000): Promise<ethers.TransactionReceipt | null> {
        console.log('⏳ Waiting for transaction:', txHash);

        try {
            const receipt = await this.provider.waitForTransaction(txHash, 1, timeoutMs);

            if (receipt) {
                console.log('✅ Transaction confirmed in block:', receipt.blockNumber);
                console.log('   Status:', receipt.status === 1 ? 'Success ✅' : 'Failed ❌');
                console.log('   Gas used:', receipt.gasUsed.toString());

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

    async getTransactionReceipt(txHash: string): Promise<ethers.TransactionReceipt | null> {
        try {
            return await this.provider.getTransactionReceipt(txHash);
        } catch (error) {
            console.error('Failed to get receipt:', error);
            return null;
        }
    }

    async getBlockNumber(): Promise<number> {
        return await this.provider.getBlockNumber();
    }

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

    async estimateUserOperationGas(userOp: UserOperation): Promise<{
        preVerificationGas: string;
        verificationGasLimit: string;
        callGasLimit: string;
    }> {
        console.log('⛽ Estimating UserOperation gas...');

        try {
            const gasEstimate = sonicGas.calculateUserOpGas(userOp);

            console.log('✅ Sonic Gas Estimate:', {
                preVerificationGas: gasEstimate.preVerificationGas,
                verificationGasLimit: gasEstimate.verificationGasLimit,
                callGasLimit: gasEstimate.callGasLimit
            });

            return gasEstimate;

        } catch (error: any) {
            console.error('❌ Gas estimation failed:', error);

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

    async getCode(address: string): Promise<string> {
        try {
            return await this.provider.getCode(address);
        } catch (error: any) {
            console.error(`Failed to get code for ${address}:`, error.message);
            return '0x';
        }
    }

    private extractErrorDetails(error: any): string {
        if (!error) return 'Unknown error';

        let details = `Message: ${error.message || error.shortMessage || 'No message'}`;

        if (error.code) details += `\nCode: ${error.code}`;
        if (error.info?.error?.message) details += `\nInfo: ${error.info.error.message}`;
        if (error.data) details += `\nData: ${error.data.substring(0, 100)}...`;

        return details;
    }

    private decodeFailedOpError(errorData: string): void {
        try {
            const iface = new ethers.Interface([
                'error FailedOp(uint256 opIndex, string reason)'
            ]);

            const decoded = iface.parseError(errorData);
            if (decoded?.args?.[0] && decoded?.args?.[1]) {
                console.log(`🔍 Decoded FailedOp: Index=${decoded.args[0]}, Reason="${decoded.args[1]}"`);

                switch (decoded.args[1]) {
                    case 'AA24 signature error':
                        console.log('💡 Suggestion: Smart account rejected signature');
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

    getProvider(): ethers.JsonRpcProvider {
        return this.provider;
    }

    async getEntryPointInfo(): Promise<any> {
        try {
            const code = await this.provider.getCode(this.entryPointContract.target);

            return {
                address: this.entryPointContract.target,
                codeLength: (code.length - 2) / 2,
                isContract: code !== '0x',
                version: this.entryPointVersion,
                isSonic: this.isSonicChain
            };
        } catch (error: any) {
            return { error: error.message || String(error) };
        }
    }

    getEntryPointAddress(): string {
        return typeof this.entryPointContract.target === 'string'
            ? this.entryPointContract.target
            : this.entryPointContract.target.toString();
    }

    async sendTransaction(tx: any): Promise<any> {
        try {
            console.log('📤 Sending transaction...', {
                to: tx.to,
                gasLimit: tx.gasLimit?.toString()
            });

            const gasPrice = await this.getSonicGasPrice();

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

    getEntryPointAbi(): any[] {
        return EntryPointABI;
    }

    encodeFunctionCall(functionName: string, params: any[], abi: any[]): string {
        const iface = new ethers.Interface(abi);
        return iface.encodeFunctionData(functionName, params);
    }

    getChainId(): number {
        return this.chainId;
    }

    async getBundlerAddress(): Promise<string> {
        return await this.signer.getAddress();
    }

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

        if (BigInt(userOp.callGasLimit) < 1000000n) {
            issues.push(`callGasLimit ${userOp.callGasLimit} too low for Sonic (minimum 1M)`);
            suggestions.push('Increase callGasLimit to at least 3000000 (3M)');
        }

        if (BigInt(userOp.verificationGasLimit) < 1000000n) {
            issues.push(`verificationGasLimit ${userOp.verificationGasLimit} too low for Sonic`);
            suggestions.push('Increase verificationGasLimit to at least 2000000 (2M)');
        }

        const minGas = sonicGas.getFallbackGasPrice();
        if (BigInt(userOp.maxFeePerGas) < BigInt(minGas.maxFeePerGas)) {
            issues.push(`maxFeePerGas ${userOp.maxFeePerGas} < Sonic minimum ${minGas.maxFeePerGas}`);
            suggestions.push(`Set maxFeePerGas to at least ${minGas.maxFeePerGas}`);
        }

        return {
            valid: issues.length === 0,
            issues,
            suggestions
        };
    }

    async debugGetSmartAccountOwner(smartAccountAddress: string): Promise<{
        owner: string | null;
        error?: string;
    }> {
        try {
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

    async debugVerifySignature(
        userOpHash: string,
        signature: string
    ): Promise<{
        recovered: string;
        isValidFormat: boolean;
    }> {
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

    getEntryPointContract(): ethers.Contract {
        return this.entryPointContract;
    }
}
