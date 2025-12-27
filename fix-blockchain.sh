#!/bin/bash

echo "🔧 Fixing BlockchainService.ts..."

# First, backup the file
cp src/blockchain/BlockchainService.ts src/blockchain/BlockchainService.ts.backup

# Remove the broken code at the end and add proper methods
head -580 src/blockchain/BlockchainService.ts > /tmp/BlockchainService_fixed.ts

# Add the missing methods properly
cat >> /tmp/BlockchainService_fixed.ts << 'METHODS'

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

METHODS

# Replace the file
mv /tmp/BlockchainService_fixed.ts src/blockchain/BlockchainService.ts

echo "✅ BlockchainService.ts fixed!"
