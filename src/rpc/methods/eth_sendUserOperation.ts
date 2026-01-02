import { UserOperationValidator } from '../../validation/UserOperationValidator';
import { MempoolManager } from '../../mempool/MempoolManager';
import { MetricsCollector } from '../../monitoring/MetricsCollector';
import { UserOperation } from '../../types/index';
import { ethers } from 'ethers';
import { sonicGas } from '../../gas/SonicGasCalculator';
import { ChainManager } from '../../config/chains';

export class SendUserOperationMethod {
    private chainManager: ChainManager;
    private isSonicChain: boolean;

    constructor(
        private validator: UserOperationValidator,
        private mempool: MempoolManager,
        private metrics: MetricsCollector,
        private entryPointAddress: string
    ) {
        this.chainManager = ChainManager.getInstance();
        this.isSonicChain = entryPointAddress.toLowerCase() === '0xd8d429fe93230ac840c1ee3dde76f15c6a265538';
    }

    async execute(params: any[]): Promise<any> {
        const startTime = Date.now();
        console.log('\n🚀 eth_sendUserOperation called');

        try {
            if (params.length < 2) {
                throw {
                    code: -32602,
                    message: 'Invalid params: expected [userOp, entryPoint]'
                };
            }

            const [userOp, entryPoint] = params;

            console.log('📥 Received UserOperation:');
            console.log('   Sender:', userOp.sender);
            console.log('   Nonce:', userOp.nonce);
            console.log('   EntryPoint:', entryPoint);
            console.log('   Has paymaster:', !!(userOp.paymasterAndData && userOp.paymasterAndData !== '0x'));
            console.log('   Signature length:', (userOp.signature?.length || 2) - 2, 'bytes');

            // Validate entry point
            if (entryPoint.toLowerCase() !== this.entryPointAddress.toLowerCase()) {
                console.error('❌ Invalid EntryPoint:', {
                    received: entryPoint,
                    expected: this.entryPointAddress
                });

                throw {
                    code: -32500,
                    message: `Unsupported EntryPoint. Expected: ${this.entryPointAddress}`
                };
            }

            // Validate Sonic gas price
            if (this.isSonicChain) {
                console.log('🔥 Validating Sonic gas requirements...');
                const gasValidation = this.validateSonicGasPrice(userOp);
                if (!gasValidation.isValid) {
                    console.error('❌ Sonic gas validation failed:', gasValidation.errors);
                    throw {
                        code: -32501,
                        message: 'UserOperation gas price does not meet Sonic requirements',
                        data: {
                            errors: gasValidation.errors,
                            requirements: {
                                minTotal: '55000000001 wei (55 Gwei + 1 wei)',
                                suggestion: 'Set maxFeePerGas to at least 55000000001'
                            }
                        }
                    };
                }
                console.log('✅ Sonic gas validation passed');
            }

            // Format UserOperation
            const userOpFormatted = this.formatUserOperation(userOp);

            // Enhanced logging for paymaster
            if (userOpFormatted.paymasterAndData && userOpFormatted.paymasterAndData !== '0x') {
                const paymasterData = userOpFormatted.paymasterAndData.slice(2);
                if (paymasterData.length >= 40) {
                    const paymasterAddress = '0x' + paymasterData.slice(0, 40);
                    const signatureStart = 64; // address(40) + validUntil(12) + validAfter(12)
                    const hasSignature = paymasterData.length >= 194;
                    
                    console.log('🔍 Paymaster analysis:', {
                        address: paymasterAddress,
                        validUntil: '0x' + paymasterData.slice(40, 52),
                        validAfter: '0x' + paymasterData.slice(52, 64),
                        hasSignature,
                        signatureLength: hasSignature ? (paymasterData.length - 64) / 2 : 0
                    });
                }
            }

            // Validate UserOperation
            console.log('\n🔍 Validating UserOperation...');
            const validation = await this.validator.validate(userOpFormatted);

            if (!validation.isValid) {
                console.error('❌ UserOperation validation failed:', validation.error);
                console.error('❌ Validation details:', validation.validationData);

                this.metrics.recordError('validation_failed', 'SendUserOperationMethod', validation.error);

                throw {
                    code: -32500,
                    message: 'UserOperation validation failed',
                    data: {
                        error: validation.error,
                        userOpHash: validation.userOpHash,
                        suggestion: validation.validationData?.suggestion,
                        errorCode: validation.validationData?.errorCode,
                        details: validation.validationData
                    }
                };
            }

            console.log('✅✅✅ Validation passed!');
            console.log('📝 UserOp Hash:', validation.userOpHash);

            // Add to mempool
            console.log('📥 Adding to mempool...');
            await this.mempool.add(userOpFormatted, validation.userOpHash!);

            console.log('🎯 UserOperation added to mempool successfully');

            return validation.userOpHash;

        } catch (error: any) {
            console.error('\n❌ eth_sendUserOperation error:', error.message || error);
            if (error.data) {
                console.error('❌ Error data:', JSON.stringify(error.data, null, 2));
            }
            this.metrics.recordError('execution_failed', 'SendUserOperationMethod', error.message);
            throw error;
        } finally {
            const duration = Date.now() - startTime;
            console.log(`⏱️  eth_sendUserOperation executed in ${duration}ms\n`);
        }
    }

    private formatUserOperation(userOp: any): UserOperation {
        const formatted: UserOperation = {
            sender: this.ensureHex(userOp.sender, true).toLowerCase(),
            nonce: this.ensureHex(userOp.nonce),
            initCode: this.ensureHex(userOp.initCode || '0x'),
            callData: this.ensureHex(userOp.callData || '0x'),
            callGasLimit: this.ensureHex(userOp.callGasLimit || '0x3d0900'),
            verificationGasLimit: this.ensureHex(userOp.verificationGasLimit || '0x227229'),
            preVerificationGas: this.ensureHex(userOp.preVerificationGas || '0x75743'),
            maxFeePerGas: this.ensureHex(userOp.maxFeePerGas || '0x0cce416601'),
            maxPriorityFeePerGas: this.ensureHex(userOp.maxPriorityFeePerGas || '0x01'),
            paymasterAndData: this.ensureHex(userOp.paymasterAndData || '0x'),
            signature: this.ensureHex(userOp.signature || '0x')
        };

        console.log('📝 Formatted UserOperation:', {
            sender: formatted.sender,
            nonce: formatted.nonce,
            callDataLength: ethers.dataLength(formatted.callData),
            callGasLimit: formatted.callGasLimit,
            maxFeePerGas: formatted.maxFeePerGas,
            maxFeePerGasGwei: (BigInt(formatted.maxFeePerGas || '0') / 1000000000n).toString() + ' gwei',
            signatureLength: (formatted.signature.length - 2) / 2,
            paymasterDataLength: (formatted.paymasterAndData.length - 2) / 2
        });

        return formatted;
    }

    private ensureHex(value: any, isAddress: boolean = false): string {
        if (!value && value !== 0) {
            return '0x';
        }

        let strValue = String(value);

        if (strValue.startsWith('0x')) {
            strValue = strValue.slice(2);
        }

        if (strValue === '' || strValue === '0') {
            return '0x';
        }

        if (isAddress) {
            strValue = strValue.padStart(40, '0').slice(0, 40);
            return `0x${strValue.toLowerCase()}`;
        }

        if (strValue.length % 2 !== 0) {
            strValue = '0' + strValue;
        }

        return `0x${strValue.toLowerCase()}`;
    }

    async estimateGas(params: any[]): Promise<any> {
        try {
            if (params.length < 2) {
                throw {
                    code: -32602,
                    message: 'Invalid params: expected [userOp, entryPoint]'
                };
            }

            const [userOp, entryPoint] = params;

            if (entryPoint.toLowerCase() !== this.entryPointAddress.toLowerCase()) {
                throw {
                    code: -32500,
                    message: `Unsupported EntryPoint. Supported: ${this.entryPointAddress}`
                };
            }

            const userOpFormatted = this.formatUserOperation(userOp);
            const gasEstimate = await this.validator.estimateGas(userOpFormatted);

            // Add Sonic gas info
            if (this.isSonicChain) {
                return {
                    ...gasEstimate,
                    sonicRequirements: {
                        minGasPrice: '55000000001 wei (55 Gwei + 1 wei)',
                        note: 'Sonic requires 55 Gwei base fee + 1 wei priority fee'
                    }
                };
            }

            return gasEstimate;

        } catch (error: any) {
            console.error('Gas estimation failed:', error);

            // Sonic fallback
            if (this.isSonicChain) {
                return {
                    preVerificationGas: '75743',
                    verificationGasLimit: '227229',
                    callGasLimit: '4000000',
                    sonicRequirements: {
                        minGasPrice: '55000000001',
                        description: '55 Gwei + 1 wei minimum for Sonic'
                    }
                };
            }

            return {
                preVerificationGas: '0xf4240',
                verificationGasLimit: '0xf4240',
                callGasLimit: '0xf4240'
            };
        }
    }

    private validateSonicGasPrice(userOp: any): {
        isValid: boolean;
        errors: string[];
        warnings: string[];
    } {
        const errors: string[] = [];
        const warnings: string[] = [];

        try {
            const maxFeePerGas = BigInt(this.ensureHex(userOp.maxFeePerGas || '0x0'));
            const maxPriorityFeePerGas = BigInt(this.ensureHex(userOp.maxPriorityFeePerGas || '0x0'));

            // Validate using Sonic calculator
            const validation = sonicGas.validateSonicGasPrice(maxFeePerGas, maxPriorityFeePerGas);

            if (!validation.isValid) {
                errors.push(...validation.errors);
            }

            // Additional validations
            const callGasLimit = BigInt(this.ensureHex(userOp.callGasLimit || '0x0'));
            const verificationGasLimit = BigInt(this.ensureHex(userOp.verificationGasLimit || '0x0'));

            if (callGasLimit < 1000000n) {
                warnings.push(`callGasLimit ${callGasLimit} is low for Sonic (recommend ≥ 3M)`);
            }
            if (verificationGasLimit < 1000000n) {
                warnings.push(`verificationGasLimit ${verificationGasLimit} is low for Sonic (recommend ≥ 2M)`);
            }

            return {
                isValid: errors.length === 0,
                errors,
                warnings
            };

        } catch (error: any) {
            errors.push(`Failed to validate gas: ${error.message}`);
            return { isValid: false, errors, warnings: [] };
        }
    }
}
