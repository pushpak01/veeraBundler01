#!/bin/bash

echo "🔧 Fixing TypeScript errors..."

# 1. Fix wrong import path
echo "1. Fixing import path in RPCServer.ts..."
sed -i "s|from '../bundle/BundleExecutor'|from '../executor/BundleExecutor'|" src/rpc/RPCServer.ts

# 2. Add missing methods to BlockchainService.ts
echo "2. Adding missing methods to BlockchainService.ts..."
cat >> src/blockchain/BlockchainService.ts << 'METHODS'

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
            throw new Error(\`Transaction failed: \${error.message}\`);
        }
    }

    /**
     * ✅ NEW: Get entry point ABI
     */
    getEntryPointAbi(): any[] {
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
METHODS

# 3. Fix null safety errors
echo "3. Fixing null safety errors..."
# Fix BlockchainService.ts lines
sed -i '384s/parsed.args.opIndex/parsed?.args?.opIndex || "unknown"/' src/blockchain/BlockchainService.ts
sed -i '384s/parsed.args.reason/parsed?.args?.reason || "unknown"/' src/blockchain/BlockchainService.ts
sed -i '515s/decoded.args\[0\]/decoded?.args?.[0] || "unknown"/' src/blockchain/BlockchainService.ts
sed -i '515s/decoded.args\[1\]/decoded?.args?.[1] || "unknown"/' src/blockchain/BlockchainService.ts
sed -i '579s/error.message/(error as any)?.message || String(error)/' src/blockchain/BlockchainService.ts

# Fix BundleExecutor.ts lines
sed -i '290s/parsed.args.reason/parsed?.args?.reason || "unknown"/' src/executor/BundleExecutor.ts
sed -i '290s/parsed.args.opIndex/parsed?.args?.opIndex || "unknown"/' src/executor/BundleExecutor.ts
sed -i '348s/decoded.args\[0\]/decoded?.args?.[0] || "unknown"/' src/executor/BundleExecutor.ts
sed -i '348s/decoded.args\[1\]/decoded?.args?.[1] || "unknown"/' src/executor/BundleExecutor.ts
sed -i '349s/decoded.args\[1\]/decoded?.args?.[1] || "unknown"/' src/executor/BundleExecutor.ts
sed -i '349s/decoded.args\[0\]/decoded?.args?.[0] || "unknown"/' src/executor/BundleExecutor.ts

echo "✅ TypeScript errors fixed!"
