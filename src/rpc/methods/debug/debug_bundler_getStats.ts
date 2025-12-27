import { RPCServer } from '../../RPCServer';

export async function handleDebugBundlerGetStats(
  server: RPCServer,
  params: any[]
): Promise<any> {
  try {
    // Get all managers from server
    const mempool = server.getMempoolManager();
    const executor = server.getBundleExecutor();
    const db = server.getDatabaseManager();
    
    // Get stats from each component
    const mempoolStats = mempool ? {
      totalPending: mempool.getPendingCount?.(),
      allOps: mempool.getAll?.()?.length || 0
    } : { totalPending: 0, allOps: 0 };

    const executorStats = executor ? {
      lastBundleTime: executor.getLastBundleTime?.(),
      totalBundles: executor.getTotalBundles?.(),
      successRate: executor.getSuccessRate?.(),
      bundlingMode: executor.getBundlingMode?.()
    } : { lastBundleTime: 0, totalBundles: 0, successRate: 0, bundlingMode: 'manual' };

    // Try to get database stats
    let dbStats = { totalUserOps: 0, successfulOps: 0 };
    if (db) {
      try {
        dbStats = {
          totalUserOps: await (db as any).getTotalUserOps?.() || 0,
          successfulOps: await (db as any).getSuccessfulOpsCount?.() || 0
        };
      } catch (dbError) {
        console.log('Could not get database stats:', dbError);
      }
    }

    const stats = {
      timestamp: new Date().toISOString(),
      
      // Mempool stats
      mempool: mempoolStats,
      
      // Bundle executor stats
      executor: executorStats,
      
      // Database stats
      database: dbStats,
      
      // Server stats
      server: {
        uptime: process.uptime(),
        memory: {
          rss: Math.round(process.memoryUsage().rss / 1024 / 1024) + 'MB',
          heapTotal: Math.round(process.memoryUsage().heapTotal / 1024 / 1024) + 'MB',
          heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024) + 'MB'
        },
        rpcMethods: server.getSupportedMethods?.() || []
      }
    };
    
    return stats;
  } catch (error: any) {
    console.error('Error getting stats:', error);
    return {
      error: error.message,
      timestamp: new Date().toISOString()
    };
  }
}
