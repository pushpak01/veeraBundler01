import chainsConfig from '../../config/chains.json';
import { SONIC_CONSTANTS, SonicGasHelpers } from './constants';

export interface ChainConfig {
  chainId: number;
  name: string;
  rpcUrl: string;
  explorerUrl: string;
  explorerApiUrl: string;
  currencySymbol: string;
  faucetUrl: string;
  blockTime: number;
  nativeCurrency: {
    name: string;
    symbol: string;
    decimals: number;
  };
  bundler: {
    minBalance: string;
    maxBundleGas: number;
    maxUserOpsPerBundle: number;
    bundleInterval: number;
  };
  entryPoint?: string;
  sonicGas?: {
    minBaseFee: string;
    minBaseFeeWithBuffer: string;
    priorityFee: string;
    bufferPercent: number;
    type: number;
    calculator: string;
  };
  gasLimits?: {
    maxVerificationGas: number;
    maxCallGas: number;
    maxPreVerificationGas: number;
    deploymentGas: {
      callGasExtra: number;
      verificationGasExtra: number;
      preVerificationGasExtra: number;
      totalEstimate: number;
    };
    regularOpEstimate: number;
  };
}

export class ChainManager {
  private static instance: ChainManager;
  private chains: Map<number, ChainConfig>;

  private constructor() {
    this.chains = new Map();
    this.loadChains();
  }

  public static getInstance(): ChainManager {
    if (!ChainManager.instance) {
      ChainManager.instance = new ChainManager();
    }
    return ChainManager.instance;
  }

  private loadChains(): void {
    Object.entries(chainsConfig).forEach(([chainName, config]) => {
      const chainConfig = config as ChainConfig;

      if (chainConfig.chainId === 14601) {
        chainConfig.sonicGas = {
          minBaseFee: SONIC_CONSTANTS.GAS_REQUIREMENTS.MIN_BASE_FEE.toString(),
          minBaseFeeWithBuffer: SONIC_CONSTANTS.GAS_REQUIREMENTS.MIN_BASE_FEE_WITH_BUFFER.toString(),
          priorityFee: SONIC_CONSTANTS.GAS_REQUIREMENTS.PRIORITY_FEE.toString(),
          bufferPercent: SONIC_CONSTANTS.GAS_REQUIREMENTS.BASE_FEE_BUFFER_PERCENT,
          type: SONIC_CONSTANTS.GAS_REQUIREMENTS.TYPE,
          calculator: SONIC_CONSTANTS.CALCULATOR.CLASS_NAME
        };

        chainConfig.gasLimits = {
          maxVerificationGas: SONIC_CONSTANTS.GAS_LIMITS.MAX_VERIFICATION_GAS,
          maxCallGas: SONIC_CONSTANTS.GAS_LIMITS.MAX_CALL_GAS,
          maxPreVerificationGas: SONIC_CONSTANTS.GAS_LIMITS.MAX_PRE_VERIFICATION_GAS,
          deploymentGas: {
            callGasExtra: SONIC_CONSTANTS.GAS_LIMITS.DEPLOYMENT_GAS.CALL_GAS_EXTRA,
            verificationGasExtra: SONIC_CONSTANTS.GAS_LIMITS.DEPLOYMENT_GAS.VERIFICATION_GAS_EXTRA,
            preVerificationGasExtra: SONIC_CONSTANTS.GAS_LIMITS.DEPLOYMENT_GAS.PRE_VERIFICATION_GAS_EXTRA,
            totalEstimate: SONIC_CONSTANTS.GAS_LIMITS.DEPLOYMENT_GAS.TOTAL_ESTIMATE
          },
          regularOpEstimate: SONIC_CONSTANTS.GAS_LIMITS.REGULAR_OP_ESTIMATE
        };

        if (SONIC_CONSTANTS.GAS_LIMITS.MAX_BUNDLE_GAS !== chainConfig.bundler.maxBundleGas) {
          console.log(`🔥 Updating Sonic maxBundleGas from ${chainConfig.bundler.maxBundleGas} to ${SONIC_CONSTANTS.GAS_LIMITS.MAX_BUNDLE_GAS}`);
          chainConfig.bundler.maxBundleGas = SONIC_CONSTANTS.GAS_LIMITS.MAX_BUNDLE_GAS;
        }
      }

      this.chains.set(chainConfig.chainId, chainConfig);
    });
  }

  public getChain(chainId: number): ChainConfig {
    const chain = this.chains.get(chainId);
    if (!chain) {
      throw new Error(`Chain with ID ${chainId} not configured`);
    }
    return chain;
  }

  public getSonicTestnet(): ChainConfig {
    const sonicConfig = this.getChain(14601);

    console.log('🔥 Sonic Chain Configuration:');
    console.log(`   Chain ID: ${sonicConfig.chainId}`);
    console.log(`   Name: ${sonicConfig.name}`);
    console.log(`   RPC: ${sonicConfig.rpcUrl}`);
    console.log(`   Max Bundle Gas: ${sonicConfig.bundler.maxBundleGas}`);
    if (sonicConfig.sonicGas) {
      console.log(`   Min Base Fee: ${SonicGasHelpers.formatGas(BigInt(sonicConfig.sonicGas.minBaseFeeWithBuffer)).gwei} (with buffer)`);
      console.log(`   Priority Fee: ${sonicConfig.sonicGas.priorityFee} wei`);
    }

    return sonicConfig;
  }

  public getAllChains(): ChainConfig[] {
    return Array.from(this.chains.values());
  }

  public isChainSupported(chainId: number): boolean {
    return this.chains.has(chainId);
  }

  public getSonicGasConfig(chainId: number = 14601) {
    const chain = this.getChain(chainId);
    if (!chain.sonicGas) {
      throw new Error(`Chain ${chainId} does not have Sonic gas configuration`);
    }
    return chain.sonicGas;
  }

  public validateChainGasPrice(chainId: number, maxFeePerGas: bigint, maxPriorityFeePerGas: bigint): {
    isValid: boolean;
    errors: string[];
    chainName: string;
  } {
    const chain = this.getChain(chainId);

    if (chainId === 14601) {
      const validation = SonicGasHelpers.validateGasPrice(maxFeePerGas, maxPriorityFeePerGas);
      return {
        isValid: validation.isValid,
        errors: validation.errors,
        chainName: chain.name
      };
    } else {
      const errors: string[] = [];
      if (maxFeePerGas < 1000000000n) {
        errors.push(`maxFeePerGas ${maxFeePerGas} is too low (minimum 1 Gwei)`);
      }
      return {
        isValid: errors.length === 0,
        errors,
        chainName: chain.name
      };
    }
  }

  public getMinGasPrice(chainId: number = 14601): {
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    description: string;
  } {
    if (chainId === 14601) {
      return SonicGasHelpers.getMinGasPrice();
    } else {
      return {
        maxFeePerGas: '1000000000',
        maxPriorityFeePerGas: '1000000000',
        description: 'Minimum: 1 Gwei base fee + 1 Gwei priority fee'
      };
    }
  }

  public requiresSonicGasValidation(chainId: number): boolean {
    return chainId === 14601;
  }

  public getEntryPointAddress(chainId: number): string {
    if (chainId === 14601) {
      return process.env.ENTRY_POINT_ADDRESS || '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';
    }
    return '0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789';
  }

  public isSonicChain(chainId: number): boolean {
    return chainId === 14601;
  }
}
