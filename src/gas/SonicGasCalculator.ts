import { ethers } from 'ethers';

/**
 * SONIC TESTNET GAS CALCULATOR
 * Centralized gas calculation for Sonic's strict requirements
 * This is an INSTANCE class, not static
 */

export class SonicGasCalculator {
  // 🔥 SONIC CONSTANTS (do not change these)
  private readonly SONIC_MIN_BASE_FEE = 50000000000n; // 50 Gwei minimum
  private readonly SONIC_BUFFER_PERCENT = 110n; // 10% buffer
  private readonly SONIC_PRIORITY_FEE = 1n; // 1 wei
  
  // Gas limits for different operations
  private readonly DEPLOYMENT_GAS = {
    CALL_GAS_EXTRA: 5000000n,       // 5M extra for callGasLimit
    VERIFICATION_GAS_EXTRA: 3000000n, // 3M extra for verificationGasLimit
    PRE_VERIFICATION_GAS_EXTRA: 2000000n, // 2M extra for preVerificationGas
    TOTAL_ESTIMATE: 15000000n        // 15M total for deployment bundles
  };
  
  private readonly REGULAR_OP_GAS = {
    TOTAL_ESTIMATE: 8000000n,        // 8M for regular operations
    MAX_BUNDLE_GAS: 30000000n        // 30M max per bundle
  };

  // Multipliers
  private readonly ESTIMATION_MULTIPLIER = 130n; // 30% buffer (130/100 = 1.3x)
  private readonly INIT_CODE_MULTIPLIER = 250n;  // 2.5x for initCode (250/100)

  /**
   * Calculate Sonic-compliant gas prices
   * Uses eth_feeHistory as required by Sonic
   */
  async calculateGasPrice(provider: ethers.JsonRpcProvider): Promise<{
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
  }> {
    try {
      console.log('🔥 Calculating Sonic gas price via eth_feeHistory...');
      
      // 🔥 SONIC REQUIREMENT: Must use eth_feeHistory
      const feeHistory = await provider.send("eth_feeHistory", [
        "0x1",      // 1 block
        "latest",   // Latest block
        [50]        // 50th percentile
      ]);

      // Get base fee from latest block
      const baseFeePerGas = BigInt(feeHistory.baseFeePerGas[feeHistory.baseFeePerGas.length - 1]);
      
      console.log(`📊 Raw base fee: ${ethers.formatUnits(baseFeePerGas, 'gwei')} gwei`);

      // Apply Sonic's 10% buffer
      let bufferedBaseFee = baseFeePerGas * this.SONIC_BUFFER_PERCENT / 100n;
      
      // Ensure minimum 55 Gwei (50 + 10%)
      const sonicMinWithBuffer = this.SONIC_MIN_BASE_FEE * this.SONIC_BUFFER_PERCENT / 100n;
      if (bufferedBaseFee < sonicMinWithBuffer) {
        console.log(`⚠️ Base fee too low, using Sonic minimum: 55 gwei`);
        bufferedBaseFee = sonicMinWithBuffer;
      }

      const maxFeePerGas = bufferedBaseFee + this.SONIC_PRIORITY_FEE;

      console.log(`✅ Sonic Gas Price Calculated:`);
      console.log(`   Base Fee: ${ethers.formatUnits(bufferedBaseFee, 'gwei')} gwei`);
      console.log(`   Priority Fee: ${this.SONIC_PRIORITY_FEE} wei`);
      console.log(`   Max Fee Per Gas: ${ethers.formatUnits(maxFeePerGas, 'gwei')} gwei`);

      return {
        maxFeePerGas: maxFeePerGas.toString(),
        maxPriorityFeePerGas: this.SONIC_PRIORITY_FEE.toString()
      };

    } catch (error) {
      console.error('❌ Failed to fetch Sonic gas price:', error);
      
      // Fallback to Sonic minimums
      const fallbackBase = this.SONIC_MIN_BASE_FEE * this.SONIC_BUFFER_PERCENT / 100n;
      const fallbackMaxFee = fallbackBase + this.SONIC_PRIORITY_FEE;
      
      console.log(`🔄 Using Sonic fallback: ${ethers.formatUnits(fallbackMaxFee, 'gwei')} gwei`);
      
      return {
        maxFeePerGas: fallbackMaxFee.toString(),
        maxPriorityFeePerGas: this.SONIC_PRIORITY_FEE.toString()
      };
    }
  }

  /**
   * Get fallback gas prices (when RPC fails)
   */
  getFallbackGasPrice(): {
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
  } {
    const baseFee = this.SONIC_MIN_BASE_FEE * this.SONIC_BUFFER_PERCENT / 100n;
    const maxFeePerGas = baseFee + this.SONIC_PRIORITY_FEE;
    
    return {
      maxFeePerGas: maxFeePerGas.toString(),
      maxPriorityFeePerGas: this.SONIC_PRIORITY_FEE.toString()
    };
  }

  /**
   * Calculate gas for a UserOperation
   */
  calculateUserOpGas(userOp: any): {
    preVerificationGas: string;
    verificationGasLimit: string;
    callGasLimit: string;
  } {
    const baseGas = 21000n;
    const callDataLength = ethers.dataLength(userOp.callData) || 0;
    
    // 🔥 SONIC: Higher gas per byte
    const dataGas = BigInt(callDataLength) * 68n; // 68 gas per non-zero byte
    
    // Apply Sonic multipliers
    const preVerificationGas = (baseGas + dataGas) * this.ESTIMATION_MULTIPLIER / 100n;
    const verificationGasLimit = preVerificationGas * 3n;
    
    // Higher default for Sonic
    const callGasLimit = BigInt(userOp.callGasLimit || '3000000');

    console.log(`🔥 Sonic UserOp Gas Calculation:`);
    console.log(`   Call Data Length: ${callDataLength} bytes`);
    console.log(`   PreVerificationGas: ${preVerificationGas}`);
    console.log(`   VerificationGasLimit: ${verificationGasLimit}`);
    console.log(`   CallGasLimit: ${callGasLimit}`);

    return {
      preVerificationGas: preVerificationGas.toString(),
      verificationGasLimit: verificationGasLimit.toString(),
      callGasLimit: callGasLimit.toString()
    };
  }

  /**
   * Adjust gas for initCode (account deployment)
   */
  adjustGasForInitCode(userOp: any): any {
    if (!userOp.initCode || userOp.initCode === '0x') {
      return userOp;
    }

    console.log(`🔥 Adjusting gas for initCode (account deployment)`);
    
    const currentCallGas = BigInt(userOp.callGasLimit);
    const currentVerificationGas = BigInt(userOp.verificationGasLimit);
    const currentPreVerificationGas = BigInt(userOp.preVerificationGas);

    // Add Sonic-specific deployment gas
    userOp.callGasLimit = (currentCallGas + this.DEPLOYMENT_GAS.CALL_GAS_EXTRA).toString();
    userOp.verificationGasLimit = (currentVerificationGas + this.DEPLOYMENT_GAS.VERIFICATION_GAS_EXTRA).toString();
    userOp.preVerificationGas = (currentPreVerificationGas + this.DEPLOYMENT_GAS.PRE_VERIFICATION_GAS_EXTRA).toString();

    console.log(`   callGasLimit: ${currentCallGas} → ${userOp.callGasLimit}`);
    console.log(`   verificationGasLimit: ${currentVerificationGas} → ${userOp.verificationGasLimit}`);
    console.log(`   preVerificationGas: ${currentPreVerificationGas} → ${userOp.preVerificationGas}`);

    return userOp;
  }

  /**
   * Estimate total gas for a bundle
   */
  estimateBundleGas(userOps: any[], hasInitCode: boolean): bigint {
    if (hasInitCode) {
      console.log(`🔥 Using deployment gas estimate: ${this.DEPLOYMENT_GAS.TOTAL_ESTIMATE}`);
      return this.DEPLOYMENT_GAS.TOTAL_ESTIMATE;
    } else {
      console.log(`🔥 Using regular op gas estimate: ${this.REGULAR_OP_GAS.TOTAL_ESTIMATE}`);
      return this.REGULAR_OP_GAS.TOTAL_ESTIMATE;
    }
  }

  /**
   * Add buffer to gas estimate (for execution)
   */
  addGasBuffer(estimatedGas: bigint, percent: number = 50): bigint {
    const buffer = estimatedGas * BigInt(100 + percent) / 100n;
    
    // Cap at Sonic's max bundle gas
    return buffer > this.REGULAR_OP_GAS.MAX_BUNDLE_GAS 
      ? this.REGULAR_OP_GAS.MAX_BUNDLE_GAS 
      : buffer;
  }

  /**
   * Validate if gas prices meet Sonic requirements
   */
  validateSonicGasPrice(maxFeePerGas: bigint, maxPriorityFeePerGas: bigint): {
    isValid: boolean;
    errors: string[];
  } {
    const errors: string[] = [];

    // Check priority fee
    if (maxPriorityFeePerGas !== this.SONIC_PRIORITY_FEE) {
      errors.push(`Priority fee must be ${this.SONIC_PRIORITY_FEE} wei, got ${maxPriorityFeePerGas}`);
    }

    // Calculate base fee
    const baseFee = maxFeePerGas - maxPriorityFeePerGas;
    const minBaseFeeWithBuffer = this.SONIC_MIN_BASE_FEE * this.SONIC_BUFFER_PERCENT / 100n;

    if (baseFee < minBaseFeeWithBuffer) {
      errors.push(`Base fee ${ethers.formatUnits(baseFee, 'gwei')}gwei < Sonic minimum ${ethers.formatUnits(minBaseFeeWithBuffer, 'gwei')}gwei`);
    }

    return {
      isValid: errors.length === 0,
      errors
    };
  }

  /**
   * Format gas values for logging
   */
  formatGasForLogging(gas: bigint | string): string {
    const gasBigInt = typeof gas === 'string' ? BigInt(gas) : gas;
    const inGwei = ethers.formatUnits(gasBigInt, 'gwei');
    return `${gasBigInt} (${inGwei} gwei)`;
  }

  /**
   * Get all Sonic constants for configuration
   */
  getConfig() {
    return {
      minBaseFee: this.SONIC_MIN_BASE_FEE.toString(),
      minBaseFeeWithBuffer: (this.SONIC_MIN_BASE_FEE * this.SONIC_BUFFER_PERCENT / 100n).toString(),
      priorityFee: this.SONIC_PRIORITY_FEE.toString(),
      bufferPercent: Number((this.SONIC_BUFFER_PERCENT - 100n).toString()),
      deploymentGas: {
        callGasExtra: this.DEPLOYMENT_GAS.CALL_GAS_EXTRA.toString(),
        verificationGasExtra: this.DEPLOYMENT_GAS.VERIFICATION_GAS_EXTRA.toString(),
        preVerificationGasExtra: this.DEPLOYMENT_GAS.PRE_VERIFICATION_GAS_EXTRA.toString(),
        totalEstimate: this.DEPLOYMENT_GAS.TOTAL_ESTIMATE.toString()
      },
      regularOpGas: {
        totalEstimate: this.REGULAR_OP_GAS.TOTAL_ESTIMATE.toString(),
        maxBundleGas: this.REGULAR_OP_GAS.MAX_BUNDLE_GAS.toString()
      }
    };
  }
}

// Export singleton instance for easy use
export const sonicGas = new SonicGasCalculator();
