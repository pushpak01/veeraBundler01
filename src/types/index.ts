export interface UserOperation {
    sender: string;
    nonce: string;
    initCode: string;
    callData: string;
    callGasLimit: string;
    verificationGasLimit: string;
    preVerificationGas: string;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    paymasterAndData: string;
    signature: string;
}

export interface RPCRequest {
    jsonrpc: string;
    id: number | string;
    method: string;
    params: any[];
}

export interface RPCResponse {
    jsonrpc: string;
    id: number | string | null;
    result?: any;
    error?: {
        code: number;
        message: string;
        data?: any;
    };
}

export interface ValidationResult {
    preOpGas: bigint;
    prefund: bigint;
    sigFailed: boolean;
    validAfter: number;
    validUntil: number;
    paymasterContext: string;
}

export interface UserOperationReceipt {
    userOpHash: string;
    sender: string;
    paymaster?: string;
    nonce: bigint;
    success: boolean;
    actualGasCost: bigint;
    actualGasUsed: bigint;
    logs: any[];
    receipt: any;
}
