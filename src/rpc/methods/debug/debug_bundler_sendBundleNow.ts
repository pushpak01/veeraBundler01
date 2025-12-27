import { RPCServer } from '../../RPCServer';
import { BundleExecutor } from '../../../executor/BundleExecutor';

export async function handleDebugBundlerSendBundleNow(
  server: RPCServer,
  params: any[]
): Promise<any> {
  try {
    const [entryPoint] = params;
    
    // Get bundle executor from server
    const executor = server.getBundleExecutor();
    if (!executor) {
      throw new Error('Bundle executor not available');
    }
    
    console.log('⚡ Manually triggering bundle creation...');
    
    // Force bundle creation and execution
    const result = await executor.createAndSendBundle(entryPoint);
    
    return {
      success: true,
      bundleHash: result.bundleHash,
      transactionHash: result.transactionHash,
      userOpsCount: result.userOpsCount,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('Error sending bundle:', error);
    throw error;
  }
}
