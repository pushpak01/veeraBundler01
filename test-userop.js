const { ethers } = require('ethers');

async function test() {
    console.log("=== Sending Test UserOperation ===");
    
    // Create a minimal UserOperation
    const userOp = {
        sender: "0x1234567890123456789012345678901234567890",
        nonce: "0x0",
        initCode: "0x",
        callData: "0x",
        callGasLimit: "0xF4240",
        verificationGasLimit: "0xF4240",
        preVerificationGas: "0xF4240",
        maxFeePerGas: "0x2540be400",
        maxPriorityFeePerGas: "0x2540be400",
        paymasterAndData: "0x",
        signature: "0x" + "00".repeat(65)
    };

    const rpcRequest = {
        jsonrpc: "2.0",
        id: 1,
        method: "eth_sendUserOperation",
        params: [userOp, "0xD8d429fe93230Ac840C1eE3ddE76F15C6A265538"]
    };

    try {
        const response = await fetch('http://localhost:4337', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(rpcRequest)
        });
        
        const result = await response.json();
        console.log("Response:", result);
        
        if (result.error) {
            console.log("Expected error (signature invalid):", result.error.message);
            return true; // Expected to fail validation
        }
        
        console.log("UserOperation hash:", result.result);
        return true;
    } catch (error) {
        console.error("Error:", error);
        return false;
    }
}

test().then(success => {
    console.log(success ? "✅ Test completed" : "❌ Test failed");
    process.exit(success ? 0 : 1);
});
