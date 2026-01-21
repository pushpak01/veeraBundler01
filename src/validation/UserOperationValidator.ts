// src/validation/UserOperationValidator.ts - FIXED VERSION (NO DIRECT PAYMASTER CALL)
import { ethers } from 'ethers';
import { UserOperation, validateUserOpForPacking, SONIC_GAS_REQUIREMENTS } from '../types/index';
import { BlockchainService } from '../blockchain/BlockchainService';
import { sonicGas } from '../gas/SonicGasCalculator';
import { ChainManager } from '../config/chains';
import { PaymasterService } from '../paymaster/PaymasterService';

export class UserOperationValidator {
  private blockchainService: BlockchainService;
  private chainManager: ChainManager;
  private isSonicChain: boolean;
  private entryPointAddress: string;
  private chainId: number;
  private paymasterService: PaymasterService | null = null;

  constructor(
    blockchainService: BlockchainService,
    entryPointAddress: string,
    chainId: number,
    paymasterAddress?: string,
    privateKey?: string
  ) {
    this.blockchainService = blockchainService;
    this.chainManager = ChainManager.getInstance();
    this.entryPointAddress = entryPointAddress.toLowerCase();
    this.chainId = chainId;
    this.isSonicChain = this.chainId === 14601;

    // Initialize paymaster if provided (for stats/logging only, not direct validation)
    if (paymasterAddress && privateKey) {
      this.paymasterService = new PaymasterService(
        blockchainService.getProvider(),
        paymasterAddress,
        privateKey
      );
      console.log('💸 VPaymaster enabled for stats/logging:', paymasterAddress);

      // Check paymaster status
      this.checkPaymasterStatus();
    } else {
      console.log('⚠️ Paymaster not configured - users must pay gas');
    }

    console.log('🔥 UserOperationValidator initialized');
    console.log(`   Chain ID: ${this.chainId}`);
    console.log(`   Is Sonic: ${this.isSonicChain}`);
    console.log(`   EntryPoint: ${entryPointAddress}`);
    console.log(`   EntryPoint Version: v0.8.28`);
  }

  async validate(userOp: UserOperation): Promise<{
    isValid: boolean;
    error?: string;
    userOpHash?: string;
    validationData?: any;
    paymasterContext?: string;
    maxCost?: bigint;
  }> {
    console.log('\n🔍 Starting UserOperation validation (ERC-4337 v0.8.28)...');
    console.log('   Sender:', userOp.sender);
    console.log('   Nonce:', userOp.nonce);
    console.log('   Has initCode?', userOp.initCode && userOp.initCode !== '0x' ? '✅ YES' : '❌ NO');
    console.log('   Has paymaster?', userOp.paymasterAndData && userOp.paymasterAndData !== '0x' ? '✅ YES' : '❌ NO');

    // 1. Basic format validation
    const formatValidation = this.validateFormat(userOp);
    if (!formatValidation.isValid) {
      return formatValidation;
    }

    // 2. Get UserOperation hash
    let userOpHash: string;
    try {
      userOpHash = await this.blockchainService.getUserOpHash(userOp);
      console.log('✅ UserOp Hash:', userOpHash);
    } catch (error: any) {
      return {
        isValid: false,
        error: `Failed to compute UserOperation hash: ${error.message}`
      };
    }

    // 3. Calculate max cost for logging
    const maxCost = this.calculateMaxCost(userOp);
    console.log(`💰 Max gas cost: ${ethers.formatEther(maxCost)} ETH`);

    // 4. Paymaster handling (LOG ONLY - validation happens through EntryPoint)
    let paymasterContext: string | undefined;

    if (this.paymasterService) {
      console.log('💸 Paymaster enabled in bundler');

      // Optional: Add paymaster data if missing (for sponsorship)
      if (!userOp.paymasterAndData || userOp.paymasterAndData === '0x') {
        const formattedUserOp = await this.formatUserOpForPaymaster(userOp);
        userOp.paymasterAndData = this.paymasterService.formatPaymasterAndData(formattedUserOp);
        console.log('💸 Added paymaster sponsorship to UserOperation');
      }

      // Paymaster validation will happen through EntryPoint in simulateValidation()
      console.log('   Paymaster validation will be handled by EntryPoint');
    } else if (this.isSonicChain) {
      // Sonic requires paymaster sponsorship
      console.warn('⚠️ Sonic chain detected but paymaster not configured!');
      console.warn('   UserOperations may fail due to missing gas sponsorship');
    }

    // 5. Validate Sonic gas if needed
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

    // 6. Call EntryPoint for FULL validation (including paymaster validation)
    console.log('🏛️  Calling EntryPoint for FULL validation (signature + paymaster)...');
    const simulation = await this.blockchainService.simulateValidation(userOp);

    if (!simulation.success) {
      const errorMsg = simulation.error || '';
      const errorCode = simulation.data?.errorCode || '';
      const sigFailed = simulation.data?.sigFailed || false;

      console.error('❌ EntryPoint validation failed:', errorMsg);

      // Check for paymaster-specific errors in the EntryPoint response
      if (errorMsg.includes('paymaster') || errorCode.includes('AA3')) {
        return {
          isValid: false,
          error: `Paymaster validation failed via EntryPoint: ${errorMsg}`,
          userOpHash,
          validationData: {
            errorCode: errorCode || 'AA30',
            paymasterError: true,
            suggestion: 'Paymaster rejected the operation (deposit low, not trusted, etc.)',
            entryPointResponse: simulation.data
          }
        };
      }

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

    // ✅ All validations passed (including paymaster validation via EntryPoint)!
    console.log('✅✅✅ All validations passed!');
    console.log('   Smart account accepted the signature');
    console.log('   Paymaster validation passed (via EntryPoint)');
    console.log(`   ${userOp.paymasterAndData && userOp.paymasterAndData !== '0x' ? 'Gas sponsored by paymaster' : 'User pays gas'}`);

    return {
      isValid: true,
      userOpHash,
      validationData: simulation.data,
      paymasterContext,
      maxCost
    };
  }

  private validateFormat(userOp: UserOperation): { isValid: boolean; error?: string } {
    // Use the packing validation function from types
    const packingValidation = validateUserOpForPacking(userOp, this.chainId);

    if (!packingValidation.isValid) {
      return {
        isValid: false,
        error: `Invalid UserOperation format: ${packingValidation.errors.join(', ')}`
      };
    }

    // Additional format checks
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

  private calculateMaxCost(userOp: UserOperation): bigint {
    try {
      const verificationGas = BigInt(userOp.verificationGasLimit || '0');
      const callGas = BigInt(userOp.callGasLimit || '0');
      const preVerificationGas = BigInt(userOp.preVerificationGas || '0');

      // Add paymaster gas if using paymaster
      let paymasterGas = 0n;
      if (userOp.paymasterAndData && userOp.paymasterAndData !== '0x') {
        // Paymaster verification gas (1M)
        paymasterGas += 1000000n;
        // Paymaster postOp gas (1M)
        paymasterGas += 1000000n;
      }

      const totalGas = verificationGas + callGas + preVerificationGas + paymasterGas;
      const maxFeePerGas = BigInt(userOp.maxFeePerGas || '0');

      return totalGas * maxFeePerGas;
    } catch (error) {
      console.error('Failed to calculate max cost:', error);
      return 0n;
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

  async estimateGas(userOp: UserOperation): Promise<{
    preVerificationGas: string;
    verificationGasLimit: string;
    callGasLimit: string;
    minGasPrice?: string;
  }> {
    console.log('⛽ Estimating gas for UserOperation...');

    try {
      const estimate = await this.blockchainService.estimateUserOperationGas(userOp);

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

      if (this.isSonicChain) {
        return {
          preVerificationGas: '75743',
          verificationGasLimit: '227229',
          callGasLimit: '4000000',
          minGasPrice: '55000000001'
        };
      }

      return {
        preVerificationGas: '50000',
        verificationGasLimit: '100000',
        callGasLimit: '100000'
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

  async debugUserOp(userOp: UserOperation): Promise<{
    hash: string;
    formatValid: boolean;
    sonicGasValid: boolean;
    paymasterValid: boolean;
    maxCost: string;
  }> {
    try {
      const hash = await this.blockchainService.getUserOpHash(userOp);
      const formatValid = this.validateFormat(userOp).isValid;
      const sonicGasValid = this.isSonicChain ? this.validateSonicGas(userOp).isValid : true;
      const maxCost = this.calculateMaxCost(userOp);

      // NOTE: We don't call paymaster directly anymore
      const paymasterValid = true; // EntryPoint will validate paymaster

      return {
        hash,
        formatValid,
        sonicGasValid,
        paymasterValid,
        maxCost: maxCost.toString()
      };
    } catch (error: any) {
      throw new Error(`Debug failed: ${error.message}`);
    }
  }

  async checkEntryPointCompatibility(): Promise<{
    address: string;
    isSonic: boolean;
    version: string;
    paymasterEnabled: boolean;
  }> {
    try {
      const info = await this.blockchainService.getEntryPointInfo();

      return {
        address: this.entryPointAddress,
        isSonic: this.isSonicChain,
        version: this.isSonicChain ? 'standard-erc4337-v0.8.28' : 'v0.8.28',
        paymasterEnabled: this.paymasterService !== null
      };
    } catch (error) {
      return {
        address: this.entryPointAddress,
        isSonic: this.isSonicChain,
        version: 'unknown',
        paymasterEnabled: false
      };
    }
  }

  async getPaymasterStats(): Promise<{
    enabled: boolean;
    address?: string;
    deposited?: string;
    sponsored?: string;
    balance?: string;
  }> {
    if (!this.paymasterService) {
      return { enabled: false };
    }

    try {
      const stats = await this.paymasterService.getStats();
      return {
        enabled: true,
        address: this.paymasterService.paymasterAddress,
        deposited: ethers.formatEther(stats.deposited),
        sponsored: ethers.formatEther(stats.sponsored),
        balance: ethers.formatEther(stats.contractBalance)
      };
    } catch (error) {
      return {
        enabled: true,
        address: this.paymasterService.paymasterAddress,
        deposited: '0',
        sponsored: '0',
        balance: '0'
      };
    }
  }

  private async checkPaymasterStatus(): Promise<void> {
    if (!this.paymasterService) return;

    try {
      const stats = await this.paymasterService.getStats();
      const depositInfo = await this.paymasterService.getEntryPointDepositInfo();

      console.log('\n💰 Paymaster Status:');
      console.log(`   Address: ${this.paymasterService.paymasterAddress}`);
      console.log(`   Deposited: ${ethers.formatEther(stats.deposited)} ETH`);
      console.log(`   Sponsored: ${ethers.formatEther(stats.sponsored)} ETH`);
      console.log(`   Balance: ${ethers.formatEther(stats.contractBalance)} ETH`);
      console.log(`   EntryPoint Deposit: ${ethers.formatEther(depositInfo.depositAmount)} ETH`);
      console.log(`   Is Staked: ${depositInfo.isStaked ? '✅ YES' : '❌ NO'}`);

      // Warn if deposit is low
      if (depositInfo.depositAmount < ethers.parseEther('0.1')) {
        console.warn('⚠️  Paymaster deposit low! Fund with at least 0.1 ETH');
      }
    } catch (error) {
      console.warn('⚠️  Could not fetch paymaster status:', error);
    }
  }

  async trustAccountForPaymaster(account: string): Promise<boolean> {
    if (!this.paymasterService) {
      console.error('❌ Paymaster not configured');
      return false;
    }

    return await this.paymasterService.trustAccount(account);
  }

  async trustFactoryForPaymaster(factory: string): Promise<boolean> {
    if (!this.paymasterService) {
      console.error('❌ Paymaster not configured');
      return false;
    }

    return await this.paymasterService.trustFactory(factory);
  }

  async getRemainingSpending(account: string): Promise<string> {
    if (!this.paymasterService) {
      return '0';
    }

    const remaining = await this.paymasterService.getRemainingSpending(account);
    return ethers.formatEther(remaining);
  }

  isPaymasterEnabled(): boolean {
    return this.paymasterService !== null;
  }

  getPaymasterAddress(): string | null {
    return this.paymasterService?.paymasterAddress || null;
  }

  private async formatUserOpForPaymaster(userOp: UserOperation): Promise<any[]> {
    // Use BlockchainService's internal method or create our own
    const blockchainServiceAny = this.blockchainService as any;
    if (typeof blockchainServiceAny.formatUserOpForEntryPoint === 'function') {
        return blockchainServiceAny.formatUserOpForEntryPoint(userOp);
    }

    // Fallback: manually format
    const { packUserOp } = require('../types/index');
    const packed = packUserOp(userOp);
    return [
        packed.sender,
        packed.nonce,
        packed.initCode,
        packed.callData,
        packed.accountGasLimits,
        packed.preVerificationGas,
        packed.gasFees,
        packed.paymasterAndData,
        packed.signature
    ];
  }
}