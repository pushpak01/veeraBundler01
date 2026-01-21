// src/types/index.ts - COMPLETE FIXED FOR SONIC + VPAYMASTER
import { ethers } from 'ethers';

// ====================== ERC-4337 v0.8.28 TYPES ======================

export interface PackedUserOperation {
    sender: string;
    nonce: string;
    initCode: string;
    callData: string;
    accountGasLimits: string;
    preVerificationGas: string;
    gasFees: string;
    paymasterAndData: string;
    signature: string;
}

export interface UserOperationLegacy {
    sender: string;
    nonce: string;
    initCode?: string;
    callData?: string;
    callGasLimit: string;
    verificationGasLimit: string;
    preVerificationGas: string;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    paymasterAndData?: string;
    signature: string;

    userOpHash?: string;
    status?: string;
    submittedAt?: Date;
    confirmedAt?: Date;
    errorMessage?: string;
    txHash?: string;
    gasUsed?: string;
    gasCost?: string;
    blockNumber?: number;
}

export type UserOperation = UserOperationLegacy;

// ====================== PAYMASTER TYPES ======================

export interface PaymasterValidation {
    isValid: boolean;
    context?: string;
    validationData?: string;
    error?: string;
}

export interface PaymasterData {
    address: string;
    verificationGasLimit: string;
    postOpGasLimit: string;
    signature: string;
}

// ====================== SONIC CONSTANTS ======================

export class SONIC_GAS_REQUIREMENTS {
    static readonly SONIC_CHAIN_ID = 14601;
    static readonly MIN_BASE_FEE = 50000000000n;
    static readonly BASE_FEE_BUFFER = 110n;
    static readonly PRIORITY_FEE = 1n;

    static readonly MIN_BASE_FEE_WITH_BUFFER = (this.MIN_BASE_FEE * this.BASE_FEE_BUFFER) / 100n;
    static readonly MIN_TOTAL_FEE = this.MIN_BASE_FEE_WITH_BUFFER + this.PRIORITY_FEE;

    // 🔥 REALISTIC GAS LIMITS (updated from insane values)
    static readonly MIN_CALL_GAS_LIMIT = 300000n;       // 0.3M (was 3,000,000)
    static readonly MIN_VERIFICATION_GAS_LIMIT = 200000n; // 0.2M (was 2,000,000)
    static readonly MIN_PRE_VERIFICATION_GAS = 50000n;   // 0.05M (was 100,000)

    static getMinGasPrice() {
        return {
            maxFeePerGas: this.MIN_TOTAL_FEE.toString(),
            maxPriorityFeePerGas: this.PRIORITY_FEE.toString(),
            description: 'Sonic Testnet requires minimum 55 Gwei base fee + 1 wei priority fee'
        };
    }

    static validateSonicGas(userOp: UserOperationLegacy, chainId: number) {
        const errors: string[] = [];

        if (chainId !== this.SONIC_CHAIN_ID) {
            return { isValid: true, errors: [] };
        }

        try {
            const maxFeePerGas = BigInt(userOp.maxFeePerGas || '0');
            const minTotal = this.MIN_TOTAL_FEE;

            if (maxFeePerGas < minTotal) {
                errors.push(`Sonic requires min gas price of ${ethers.formatUnits(minTotal, 'gwei')} gwei, got ${ethers.formatUnits(maxFeePerGas, 'gwei')} gwei`);
            }

            const maxPriorityFeePerGas = BigInt(userOp.maxPriorityFeePerGas || '0');
            if (maxPriorityFeePerGas !== this.PRIORITY_FEE) {
                errors.push(`Sonic requires priority fee of ${this.PRIORITY_FEE} wei, got ${maxPriorityFeePerGas} wei`);
            }

            const callGas = BigInt(userOp.callGasLimit || '0');
            const verificationGas = BigInt(userOp.verificationGasLimit || '0');
            const preVerificationGas = BigInt(userOp.preVerificationGas || '0');

            if (callGas < this.MIN_CALL_GAS_LIMIT) {
                errors.push(`callGasLimit ${callGas} too low for Sonic (minimum ${this.MIN_CALL_GAS_LIMIT})`);
            }

            if (verificationGas < this.MIN_VERIFICATION_GAS_LIMIT) {
                errors.push(`verificationGasLimit ${verificationGas} too low for Sonic (minimum ${this.MIN_VERIFICATION_GAS_LIMIT})`);
            }

            if (preVerificationGas < this.MIN_PRE_VERIFICATION_GAS) {
                errors.push(`preVerificationGas ${preVerificationGas} too low for Sonic (minimum ${this.MIN_PRE_VERIFICATION_GAS})`);
            }

        } catch (error) {
            errors.push(`Failed to validate Sonic gas: ${error}`);
        }

        return { isValid: errors.length === 0, errors };
    }
}

// ====================== PACKING/UNPACKING ======================

export function packUserOp(userOp: UserOperationLegacy): PackedUserOperation {
    const verificationGas = BigInt(userOp.verificationGasLimit || "0");
    const callGas = BigInt(userOp.callGasLimit || "0");

    if (verificationGas >= (1n << 128n)) {
        throw new Error(`verificationGasLimit too large: ${verificationGas}`);
    }
    if (callGas >= (1n << 128n)) {
        throw new Error(`callGasLimit too large: ${callGas}`);
    }

    const accountGasLimits = (verificationGas << 128n) | callGas;

    const maxPriorityFeePerGas = BigInt(userOp.maxPriorityFeePerGas || "0");
    const maxFeePerGas = BigInt(userOp.maxFeePerGas || "0");

    if (maxPriorityFeePerGas >= (1n << 128n)) {
        throw new Error(`maxPriorityFeePerGas too large: ${maxPriorityFeePerGas}`);
    }
    if (maxFeePerGas >= (1n << 128n)) {
        throw new Error(`maxFeePerGas too large: ${maxFeePerGas}`);
    }

    const gasFees = (maxPriorityFeePerGas << 128n) | maxFeePerGas;

    return {
        sender: userOp.sender,
        nonce: userOp.nonce,
        initCode: userOp.initCode || "0x",
        callData: userOp.callData || "0x",
        accountGasLimits: "0x" + accountGasLimits.toString(16).padStart(64, '0'),
        preVerificationGas: userOp.preVerificationGas,
        gasFees: "0x" + gasFees.toString(16).padStart(64, '0'),
        paymasterAndData: userOp.paymasterAndData || "0x",
        signature: userOp.signature
    };
}

export function unpackUserOp(packed: PackedUserOperation): UserOperationLegacy {
    const accountGasLimits = BigInt(packed.accountGasLimits);
    const verificationGasLimit = (accountGasLimits >> 128n).toString();
    const callGasLimit = (accountGasLimits & ((1n << 128n) - 1n)).toString();

    const gasFees = BigInt(packed.gasFees);
    const maxPriorityFeePerGas = (gasFees >> 128n).toString();
    const maxFeePerGas = (gasFees & ((1n << 128n) - 1n)).toString();

    return {
        sender: packed.sender,
        nonce: packed.nonce,
        initCode: packed.initCode !== "0x" ? packed.initCode : undefined,
        callData: packed.callData !== "0x" ? packed.callData : undefined,
        callGasLimit,
        verificationGasLimit,
        preVerificationGas: packed.preVerificationGas,
        maxFeePerGas,
        maxPriorityFeePerGas,
        paymasterAndData: packed.paymasterAndData !== "0x" ? packed.paymasterAndData : undefined,
        signature: packed.signature
    };
}

export function validateUserOpForPacking(
    userOp: UserOperationLegacy,
    chainId: number = SONIC_GAS_REQUIREMENTS.SONIC_CHAIN_ID
) {
    const errors: string[] = [];

    const requiredFields = [
        'sender', 'nonce', 'callGasLimit', 'verificationGasLimit',
        'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas', 'signature'
    ];

    for (const field of requiredFields) {
        if (!userOp[field as keyof UserOperationLegacy]) {
            errors.push(`Missing required field: ${field}`);
        }
    }

    if (!ethers.isAddress(userOp.sender)) {
        errors.push(`Invalid sender address: ${userOp.sender}`);
    }

    const numericFields = ['nonce', 'callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas'];
    for (const field of numericFields) {
        const value = userOp[field as keyof UserOperationLegacy];
        if (value && isNaN(parseInt(value.toString()))) {
            errors.push(`Invalid numeric value for ${field}: ${value}`);
        }
    }

    try {
        const verificationGas = BigInt(userOp.verificationGasLimit || "0");
        const callGas = BigInt(userOp.callGasLimit || "0");

        if (verificationGas >= (1n << 128n)) {
            errors.push(`verificationGasLimit too large: ${verificationGas}`);
        }
        if (callGas >= (1n << 128n)) {
            errors.push(`callGasLimit too large: ${callGas}`);
        }

        const maxPriorityFeePerGas = BigInt(userOp.maxPriorityFeePerGas || "0");
        const maxFeePerGas = BigInt(userOp.maxFeePerGas || "0");

        if (maxPriorityFeePerGas >= (1n << 128n)) {
            errors.push(`maxPriorityFeePerGas too large: ${maxPriorityFeePerGas}`);
        }
        if (maxFeePerGas >= (1n << 128n)) {
            errors.push(`maxFeePerGas too large: ${maxFeePerGas}`);
        }

        const sonicValidation = SONIC_GAS_REQUIREMENTS.validateSonicGas(userOp, chainId);
        if (!sonicValidation.isValid) {
            errors.push(...sonicValidation.errors);
        }

    } catch (error) {
        errors.push(`Failed to validate gas fields: ${error}`);
    }

    if (userOp.signature && (!userOp.signature.startsWith('0x') || userOp.signature.length < 132)) {
        errors.push(`Invalid signature format: ${userOp.signature}`);
    }

    return { isValid: errors.length === 0, errors };
}

// ====================== CONTRACT ADDRESSES ======================

export const SONIC_CONTRACT_ADDRESSES = {
    ENTRY_POINT: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108",
    ACCOUNT_FACTORY: "0xecf06AE3CbE6bfF2e64450C626ddbbfF03c409dA",
    NICKNAME_REGISTRY: "0xEeC1060358CF94a71d9D8eF07914F81524C780E1",
    PAYMASTER: "0xF3f5e8c291f6bA20301913468ab38f61F619aa7E",
    CREATOR_REGISTRY: "0xcE15C8A3AE043F3137608eb09BC1F6832Cb4F352"
} as const;

// Export aliases
export {
    SONIC_GAS_REQUIREMENTS as SONIC_GAS,
    SONIC_CONTRACT_ADDRESSES as SONIC_CONTRACTS
};

