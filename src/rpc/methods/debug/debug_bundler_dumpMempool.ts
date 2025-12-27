import { RPCServer } from '../../RPCServer';
import { MempoolManager } from '../../../mempool/MempoolManager';
import { DatabaseManager } from '../../../database/DatabaseManager';

export async function handleDebugBundlerDumpMempool(
  server: RPCServer,
  params: any[]
): Promise<any> {
  try {
    const [entryPoint] = params;
    
    // Get mempool instance from server
    const mempool = server.getMempoolManager();
    if (!mempool) {
      throw new Error('Mempool manager not available');
    }
    
    // Get all UserOperations from mempool
    const userOps = mempool.getPendingUserOperations(entryPoint);
    
    return {
      success: true,
      count: userOps.length,
      userOps: userOps.map(op => ({
        hash: op.hash,
        sender: op.sender,
        nonce: op.nonce,
        status: op.status,
        submittedAt: op.submittedAt,
        maxFeePerGas: op.maxFeePerGas,
        maxPriorityFeePerGas: op.maxPriorityFeePerGas
      }))
    };
  } catch (error) {
    console.error('Error dumping mempool:', error);
    throw error;
  }
}
