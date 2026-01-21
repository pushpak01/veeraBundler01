// src/rpc/methods/eth_sendUserOperation.ts - COMPLETE FIXED v0.8.28
import { UserOperationLegacy, packUserOp, validateUserOpForPacking } from '../../types/index';
import { UserOperationValidator } from '../../validation/UserOperationValidator';
import { MempoolManager } from '../../mempool/MempoolManager';
import { MetricsCollector } from '../../monitoring/MetricsCollector';

export class SendUserOperationMethod {
    constructor(
        private validator: UserOperationValidator,
        private mempool: MempoolManager,
        private metrics: MetricsCollector,
        private entryPointAddress: string
    ) {}

    async execute(params: any[]): Promise<string> {
        console.log('\n🚀 eth_sendUserOperation called');

        if (params.length < 2) {
            throw {
                code: -32602,
                message: 'Invalid params: expected [userOp, entryPoint]'
            };
        }

        const [userOp, entryPoint] = params;

        console.log('📥 Received UserOperation (legacy format from client):');
        console.log('   Sender:', userOp.sender);
        console.log('   Nonce:', userOp.nonce);
        console.log('   EntryPoint:', entryPoint);
        console.log('   Has paymaster:', userOp.paymasterAndData && userOp.paymasterAndData !== '0x' ? true : false);
        console.log('   Signature length:', (userOp.signature?.length || 2) - 2, 'bytes');

        // Validate entry point matches
        if (entryPoint.toLowerCase() !== this.entryPointAddress.toLowerCase()) {
            throw {
                code: -32602,
                message: `Unsupported entry point. Expected: ${this.entryPointAddress}, Got: ${entryPoint}`
            };
        }

        // Format UserOperation to legacy format (for internal use)
        console.log('🔧 Formatting UserOperation...');
        const formattedUserOp = this.formatUserOpForInternal(userOp);

        // Validate it can be packed
        const packingValidation = validateUserOpForPacking(formattedUserOp, 14601);
        if (!packingValidation.isValid) {
            throw {
                code: -32602,
                message: `Invalid UserOperation format: ${packingValidation.errors.join(', ')}`,
                data: { errors: packingValidation.errors }
            };
        }

        console.log('✅ Formatted UserOperation:');
        console.log('   maxFeePerGas:', formattedUserOp.maxFeePerGas);
        console.log('   maxPriorityFeePerGas:', formattedUserOp.maxPriorityFeePerGas);
        console.log('   callGasLimit:', formattedUserOp.callGasLimit);
        console.log('   verificationGasLimit:', formattedUserOp.verificationGasLimit);

        // Record metrics
        this.metrics.recordUserOpReceived(formattedUserOp);

        // Validate UserOperation
        console.log('\n🔍 Validating UserOperation...');
        const validationResult = await this.validator.validate(formattedUserOp);

        if (!validationResult.isValid) {
            this.metrics.recordUserOpValidation('failed', 'rejected');

            throw {
                code: -32500,
                message: validationResult.error || 'Validation failed',
                data: validationResult.validationData
            };
        }

        // Add to mempool
        const userOpHash = validationResult.userOpHash!;
        await this.mempool.add(formattedUserOp, userOpHash, this.entryPointAddress);

        this.metrics.recordUserOpValidation('success');

        console.log(`✅ UserOperation validated and added to mempool`);
        console.log(`   UserOp Hash: ${userOpHash}`);

        // DEBUG: Show packed format
        console.log('\n🔧 DEBUG - Packed format (for EntryPoint v0.8.28):');
        const packed = packUserOp(formattedUserOp);
        console.log('   accountGasLimits:', packed.accountGasLimits);
        console.log('   gasFees:', packed.gasFees);

        return userOpHash;
    }

    async estimateGas(params: any[]): Promise<any> {
        if (params.length < 2) {
            throw {
                code: -32602,
                message: 'Invalid params: expected [userOp, entryPoint]'
            };
        }

        const [userOp, entryPoint] = params;

        if (entryPoint.toLowerCase() !== this.entryPointAddress.toLowerCase()) {
            throw {
                code: -32602,
                message: `Unsupported entry point. Expected: ${this.entryPointAddress}`
            };
        }

        const formattedUserOp = this.formatUserOpForInternal(userOp);
        const gasEstimate = await this.validator.estimateGas(formattedUserOp);

        return gasEstimate;
    }

    /**
     * Convert RPC UserOperation to internal legacy format
     * (Clients send legacy format, we convert to packed for EntryPoint)
     */
    private formatUserOpForInternal(userOp: any): UserOperationLegacy {
        // Helper function to convert hex to decimal string
        const hexToDecimalString = (value: any): string => {
            if (!value && value !== 0 && value !== '0') {
                return '0';
            }

            try {
                if (typeof value === 'string') {
                    if (value.startsWith('0x')) {
                        return BigInt(value).toString();
                    }
                    // Check if it's already decimal
                    const decimal = BigInt(value);
                    return decimal.toString();
                } else if (typeof value === 'number' || typeof value === 'bigint') {
                    return BigInt(value).toString();
                }
            } catch (error) {
                console.warn(`Failed to convert value: ${value}, error: ${error}`);
            }

            return String(value || '0');
        };

        // Helper function to ensure valid hex
        const ensureHex = (value: any, defaultValue: string = '0x'): string => {
            if (!value) return defaultValue;
            if (typeof value === 'string' && value.startsWith('0x')) {
                return value;
            }
            // If it's not hex, assume it's already hex or convert to hex
            return value;
        };

        const formatted: UserOperationLegacy = {
            sender: (userOp.sender || '').toLowerCase(),
            nonce: hexToDecimalString(userOp.nonce),
            initCode: ensureHex(userOp.initCode),
            callData: ensureHex(userOp.callData),
            callGasLimit: hexToDecimalString(userOp.callGasLimit),
            verificationGasLimit: hexToDecimalString(userOp.verificationGasLimit),
            preVerificationGas: hexToDecimalString(userOp.preVerificationGas),
            maxFeePerGas: hexToDecimalString(userOp.maxFeePerGas),
            maxPriorityFeePerGas: hexToDecimalString(userOp.maxPriorityFeePerGas),
            paymasterAndData: ensureHex(userOp.paymasterAndData),
            signature: ensureHex(userOp.signature)
        };

        // Validate required fields
        if (!formatted.sender || !ethers.isAddress(formatted.sender)) {
            throw {
                code: -32602,
                message: `Invalid sender address: ${formatted.sender}`
            };
        }

        if (!formatted.signature || formatted.signature === '0x' || formatted.signature.length < 132) {
            throw {
                code: -32602,
                message: `Invalid or missing signature: ${formatted.signature}`
            };
        }

        return formatted;
    }

    /**
     * Get Sonic gas requirements
     */
    async getSonicGasRequirements(): Promise<any> {
        return this.validator.getSonicGasRequirements();
    }

    /**
     * Debug UserOperation
     */
    async debugUserOp(params: any[]): Promise<any> {
        if (params.length < 2) {
            throw {
                code: -32602,
                message: 'Invalid params: expected [userOp, entryPoint]'
            };
        }

        const [userOp, entryPoint] = params;

        if (entryPoint.toLowerCase() !== this.entryPointAddress.toLowerCase()) {
            throw {
                code: -32602,
                message: `Unsupported entry point. Expected: ${this.entryPointAddress}`
            };
        }

        const formattedUserOp = this.formatUserOpForInternal(userOp);
        return await this.validator.debugUserOp(formattedUserOp);
    }
}

// Import ethers for type checking
import { ethers } from 'ethers';