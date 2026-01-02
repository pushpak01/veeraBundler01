import { ethers } from 'ethers';
import { UserOperation } from '../types/index';
import { BlockchainService } from '../blockchain/BlockchainService';
import { sonicGas } from '../gas/SonicGasCalculator';
import { ChainManager } from '../config/chains';

export class UserOperationValidator {
  private blockchainService: BlockchainService;
  private chainManager: ChainManager;
  private isSonicChain: boolean;
  private entryPointAddress: string;

  constructor(blockchainService: BlockchainService, entryPointAddress: string) {
    this.blockchainService = blockchainService;
    this.chainManager = ChainManager.getInstance();
    this.entryPointAddress = entryPointAddress.toLowerCase();

    // Check if this is Sonic chain
    this.isSonicChain = this.entryPointAddress === '0xd8d429fe93230ac840c1ee3dde76f15c6a265538';

    if (this.isSonicChain) {
      console.log('🔥 UserOperationValidator: Sonic chain detected');
    }
  }

  /**
   * ✅ CORRECT ERC-4337 VALIDATION
   * Bundler validates FORMAT only, EntryPoint validates SIGNATURES
   */
  async validate(userOp: UserOperation): Promise<{
    isValid: boolean;
    error?: string;
    userOpHash?: string;
    validationData?: any;
  }> {
    console.log('\n🔍 Starting UserOperation validation...');
    console.log('   Sender:', userOp.sender);
    console.log('   Nonce:', userOp.nonce);
    console.log('   Has paymaster?', userOp.paymasterAndData && userOp.paymasterAndData !== '0x' ? '✅ YES' : '❌ NO');

    // 1. Basic format validation (bundler's job)
    const formatValidation = this.validateFormat(userOp);
    if (!formatValidation.isValid) {
      return formatValidation;
    }

    // 2. Get UserOperation hash (for logging only)
    let userOpHash: string;
    try {
      // Get hash from EntryPoint (same as client)
      userOpHash = await this.blockchainService.getUserOpHash(userOp);
      console.log('✅ Hash from EntryPoint:', userOpHash);
    } catch (error: any) {
      return {
        isValid: false,
        error: `Failed to compute UserOperation hash: ${error.message}`
      };
    }

    // ✅ 3. SKIP LOCAL SIGNATURE VALIDATION!
    // Bundler DOES NOT validate signatures for smart accounts
    // Only EntryPoint calls smartAccount.validateUserOp() for signature validation
    console.log('🔐 Skipping local signature validation - EntryPoint will validate');

    // 4. Validate Sonic gas if needed
    if (this.isSonicChain) {
      const sonicGasValidation = this.validateSonicGas(userOp);
      if (!sonicGasValidation.isValid) {
        return {
          isValid: false,
          error: `Sonic gas validation failed: ${sonicGasValidation.error}`,
          userOpHash,
          validationData: sonicGasValidation.details
        };
      }
      console.log('✅ Sonic gas validation passed');
    }

    // 5. Call EntryPoint.simulateValidation (THIS VALIDATES SIGNATURES)
    console.log('🏛️  Calling EntryPoint.simulateValidation (validates signatures)...');
    const simulation = await this.blockchainService.simulateValidation(userOp);

    if (!simulation.success) {
      const errorMsg = simulation.error || '';
      const errorCode = simulation.data?.errorCode || '';
      const sigFailed = simulation.data?.sigFailed || false;

      console.error('❌ EntryPoint validation failed:', errorMsg);

      if (sigFailed || errorCode === 'AA24' || errorMsg.includes('signature')) {
        return {
          isValid: false,
          error: 'EntryPoint signature validation failed',
          userOpHash,
          validationData: {
            errorCode: 'AA24',
            sigFailed: true,
            suggestion: 'Smart account rejected signature (owner mismatch or invalid)',
            clientHash: userOpHash,
            entryPointResponse: simulation.data
          }
        };
      }

      return {
        isValid: false,
        error: `EntryPoint validation: ${errorMsg}`,
        userOpHash,
        validationData: simulation.data
      };
    }

    // ✅ All validations passed!
    console.log('✅✅✅ EntryPoint validation passed!');
    console.log('   Smart account accepted the signature');
    return {
      isValid: true,
      userOpHash,
      validationData: simulation.data
    };
  }

  private validateFormat(userOp: UserOperation): { isValid: boolean; error?: string } {
    // Check required fields
    const requiredFields = [
      'sender', 'nonce', 'callData', 'callGasLimit',
      'verificationGasLimit', 'preVerificationGas',
      'maxFeePerGas', 'maxPriorityFeePerGas', 'signature'
    ];

    for (const field of requiredFields) {
      if (!userOp[field as keyof UserOperation]) {
        return {
          isValid: false,
          error: `Missing required field: ${field}`
        };
      }
    }

    // Validate addresses
    if (!ethers.isAddress(userOp.sender)) {
      return {
        isValid: false,
        error: `Invalid sender address: ${userOp.sender}`
      };
    }

    // Validate numeric fields
    const numericFields = [
      'nonce', 'callGasLimit', 'verificationGasLimit',
      'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas'
    ];

    for (const field of numericFields) {
      const value = userOp[field as keyof UserOperation];
      if (!value || isNaN(parseInt(value))) {
        return {
          isValid: false,
          error: `Invalid numeric value for ${field}: ${value}`
        };
      }
    }

    // Sonic-specific gas validation
    if (this.isSonicChain) {
      const callGas = BigInt(userOp.callGasLimit);
      const verificationGas = BigInt(userOp.verificationGasLimit);
      const preVerificationGas = BigInt(userOp.preVerificationGas);

      if (callGas < 1000000n) {
        return {
          isValid: false,
          error: `callGasLimit ${callGas} too low for Sonic (minimum 1M)`
        };
      }

      if (verificationGas < 1000000n) {
        return {
          isValid: false,
          error: `verificationGasLimit ${verificationGas} too low for Sonic (minimum 1M)`
        };
      }

      if (preVerificationGas < 100000n) {
        return {
          isValid: false,
          error: `preVerificationGas ${preVerificationGas} too low for Sonic (minimum 100K)`
        };
      }
    }

    // Validate paymaster if present
    if (userOp.paymasterAndData && userOp.paymasterAndData !== '0x') {
      const paymasterData = userOp.paymasterAndData.slice(2);

      if (paymasterData.length < 40) {
        return {
          isValid: false,
          error: `Invalid paymasterAndData: too short (${paymasterData.length} chars)`
        };
      }

      const paymasterAddress = '0x' + paymasterData.slice(0, 40);
      if (!ethers.isAddress(paymasterAddress)) {
        return {
          isValid: false,
          error: `Invalid paymaster address in paymasterAndData: ${paymasterAddress}`
        };
      }

      console.log('🔍 Paymaster data:', {
        address: paymasterAddress,
        dataLength: paymasterData.length,
        hasSignature: paymasterData.length >= 194
      });
    }

    return { isValid: true };
  }

  async estimateGas(userOp: UserOperation): Promise<{
    preVerificationGas: string;
    verificationGasLimit: string;
    callGasLimit: string;
    minGasPrice?: string;
  }> {
    console.log('⛽ Estimating gas for UserOperation...');

    try {
      // Use centralized calculator
      const estimate = await this.blockchainService.estimateUserOperationGas(userOp);

      // Add Sonic-specific adjustments
      if (this.isSonicChain) {
        console.log('🔥 Applying Sonic gas adjustments');
        const minGasPrice = this.chainManager.getMinGasPrice(14601);

        return {
          ...estimate,
          minGasPrice: minGasPrice.maxFeePerGas
        };
      }

      return estimate;

    } catch (error: any) {
      console.error('Gas estimation failed, using defaults:', error.message);

      // Default Sonic gas estimates
      if (this.isSonicChain) {
        return {
          preVerificationGas: '75743',
          verificationGasLimit: '227229',
          callGasLimit: '4000000',
          minGasPrice: '55000000001' // 55 Gwei + 1 wei
        };
      }

      return {
        preVerificationGas: '50000',
        verificationGasLimit: '100000',
        callGasLimit: '100000'
      };
    }
  }

  private validateSonicGas(userOp: UserOperation): {
    isValid: boolean;
    error?: string;
    details?: any;
  } {
    try {
      const maxFeePerGas = BigInt(userOp.maxFeePerGas || '0');
      const maxPriorityFeePerGas = BigInt(userOp.maxPriorityFeePerGas || '0');

      const validation = sonicGas.validateSonicGasPrice(maxFeePerGas, maxPriorityFeePerGas);

      if (!validation.isValid) {
        return {
          isValid: false,
          error: validation.errors.join(', '),
          details: {
            userOpGas: {
              maxFeePerGas: maxFeePerGas.toString(),
              maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
              maxFeePerGasGwei: (maxFeePerGas / 1000000000n).toString() + ' gwei'
            },
            sonicRequirements: {
              minBaseFee: '50000000000 wei (50 Gwei)',
              minBaseFeeWithBuffer: '55000000000 wei (55 Gwei)',
              priorityFee: '1 wei',
              minTotal: '55000000001 wei (55 Gwei + 1 wei)'
            }
          }
        };
      }

      return {
        isValid: true,
        details: {
          sonicCompliant: true,
          gasPrice: sonicGas.formatGasForLogging(maxFeePerGas)
        }
      };

    } catch (error: any) {
      return {
        isValid: false,
        error: `Failed to validate Sonic gas: ${error.message}`
      };
    }
  }

  getSonicGasRequirements(): {
    minBaseFee: string;
    minBaseFeeWithBuffer: string;
    priorityFee: string;
    minTotal: string;
    description: string;
  } {
    if (!this.isSonicChain) {
      return {
        minBaseFee: '0',
        minBaseFeeWithBuffer: '0',
        priorityFee: '0',
        minTotal: '0',
        description: 'Not a Sonic chain'
      };
    }

    const minGas = this.chainManager.getMinGasPrice(14601);
    const sonicConfig = sonicGas.getConfig();

    return {
      minBaseFee: sonicConfig.minBaseFee,
      minBaseFeeWithBuffer: sonicConfig.minBaseFeeWithBuffer,
      priorityFee: sonicConfig.priorityFee,
      minTotal: minGas.maxFeePerGas,
      description: minGas.description
    };
  }

  /**
   * ✅ Helper to debug UserOp
   */
  async debugUserOp(userOp: UserOperation): Promise<{
    hash: string;
    formatValid: boolean;
    sonicGasValid: boolean;
  }> {
    try {
      const hash = await this.blockchainService.getUserOpHash(userOp);
      const formatValid = this.validateFormat(userOp).isValid;
      const sonicGasValid = this.isSonicChain ? this.validateSonicGas(userOp).isValid : true;

      return {
        hash,
        formatValid,
        sonicGasValid
      };
    } catch (error: any) {
      throw new Error(`Debug failed: ${error.message}`);
    }
  }
}
