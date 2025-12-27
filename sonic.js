const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

class BundlerInvestigator {
    constructor() {
        this.projectRoot = __dirname;
        this.configPath = path.join(this.projectRoot, 'config', 'bundler.config.json');
        this.chainsPath = path.join(this.projectRoot, 'config', 'chains.json');
        this.dbPath = path.join(this.projectRoot, 'bundler.db');
    }

    run() {
        console.log('🔍 INVESTIGATING BUNDLER ISSUES\n');
        
        this.checkProcesses();
        this.checkConfig();
        this.checkDatabase();
        this.testEndpoints();
        this.checkSourceCode();
    }

    checkProcesses() {
        console.log('1️⃣  CHECKING RUNNING PROCESSES:');
        
        try {
            // Check Node processes
            const nodeProcesses = execSync('ps aux | grep -E "(node|bundler)" | grep -v grep', { encoding: 'utf8' });
            console.log('📟 Node processes:');
            console.log(nodeProcesses.trim() || 'No node processes found');
            
            // Check port 4337
            try {
                const portCheck = execSync('lsof -i :4337', { encoding: 'utf8' });
                console.log('\n🔌 Port 4337 listeners:');
                console.log(portCheck.trim());
            } catch {
                console.log('\n❌ Nothing listening on port 4337');
            }
            
            // Check if service is running
            try {
                const curl = execSync('curl -s http://localhost:4337', { encoding: 'utf8' });
                console.log('\n🌐 Localhost 4337 responds (may be error):');
                console.log(curl.substring(0, 200) + '...');
            } catch (error) {
                console.log('\n❌ Cannot connect to localhost:4337');
            }
        } catch (error) {
            console.log('Error checking processes:', error.message);
        }
    }

    checkConfig() {
        console.log('\n2️⃣  CHECKING CONFIGURATION:');
        
        // Check bundler.config.json
        if (fs.existsSync(this.configPath)) {
            const config = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
            console.log('📋 bundler.config.json:');
            console.log('  EntryPoint:', config.entryPoint || 'MISSING');
            console.log('  ChainId:', config.chainId || 'MISSING');
            console.log('  RPC URL:', config.rpcUrl || 'MISSING');
            console.log('  Beneficiary:', config.beneficiary || 'MISSING');
        } else {
            console.log('❌ bundler.config.json not found at:', this.configPath);
            
            // Create minimal config if missing
            console.log('💡 Creating minimal config...');
            const minimalConfig = {
                "entryPoint": "0xD8d429fe93230Ac840C1eE3ddE76F15C6A265538",
                "chainId": 14601,
                "rpcUrl": "https://rpc.testnet.soniclabs.com",
                "beneficiary": "0x0000000000000000000000000000000000000000",
                "minSignerBalance": "0.1",
                "autoBundleInterval": 30000,
                "maxBundleGas": 10000000
            };
            
            fs.writeFileSync(this.configPath, JSON.stringify(minimalConfig, null, 2));
            console.log('✅ Created config with EntryPoint:', minimalConfig.entryPoint);
        }
        
        // Check chains.json
        if (fs.existsSync(this.chainsPath)) {
            const chains = JSON.parse(fs.readFileSync(this.chainsPath, 'utf8'));
            const sonicChain = chains['14601'];
            console.log('\n📋 chains.json (14601):');
            console.log('  EntryPoint:', sonicChain?.entryPoint || 'MISSING');
            console.log('  RPC URL:', sonicChain?.rpcUrl || 'MISSING');
        }
    }

    checkDatabase() {
        console.log('\n3️⃣  CHECKING DATABASE:');
        
        if (fs.existsSync(this.dbPath)) {
            const stats = fs.statSync(this.dbPath);
            console.log('✅ Database exists:', this.dbPath);
            console.log('   Size:', stats.size, 'bytes');
            console.log('   Modified:', stats.mtime);
            
            // Try to query the database
            try {
                const sqlite3 = require('sqlite3').verbose();
                const db = new sqlite3.Database(this.dbPath);
                
                // Check all tables
                db.all("SELECT name FROM sqlite_master WHERE type='table'", (err, tables) => {
                    if (!err) {
                        console.log('   Tables:', tables.map(t => t.name).join(', '));
                        
                        // Check each table count
                        tables.forEach(table => {
                            db.get(`SELECT COUNT(*) as count FROM ${table.name}`, (err, result) => {
                                if (!err) {
                                    console.log(`   ${table.name}: ${result.count} records`);
                                }
                            });
                        });
                        
                        // Specifically check user_operations
                        db.all(`
                            SELECT status, COUNT(*) as count 
                            FROM user_operations 
                            GROUP BY status
                        `, (err, rows) => {
                            if (!err && rows.length > 0) {
                                console.log('\n   UserOperations by status:');
                                rows.forEach(row => {
                                    console.log(`     ${row.status}: ${row.count}`);
                                });
                            }
                            db.close();
                        });
                    } else {
                        console.log('   Cannot query tables:', err.message);
                        db.close();
                    }
                });
            } catch (error) {
                console.log('   Cannot open database:', error.message);
            }
        } else {
            console.log('❌ Database file not found');
        }
    }

    testEndpoints() {
        console.log('\n4️⃣  TESTING ENDPOINTS:');
        
        const testRequests = [
            { method: 'eth_chainId', params: [] },
            { method: 'eth_supportedEntryPoints', params: [] },
            { method: 'debug_bundler_getStats', params: [] },
            { method: 'debug_bundler_dumpMempool', params: [] }
        ];
        
        testRequests.forEach((request, index) => {
            setTimeout(() => {
                this.sendRPCRequest(request.method, request.params)
                    .then(response => {
                        console.log(`✅ ${request.method}:`, 
                            response.result ? 'Success' : 'Error',
                            response.error ? response.error.message : ''
                        );
                        
                        if (request.method === 'debug_bundler_dumpMempool' && response.result) {
                            console.log(`   Found ${response.result.length} UserOperations in mempool`);
                        }
                    })
                    .catch(error => {
                        console.log(`❌ ${request.method}:`, error.message);
                    });
            }, index * 500);
        });
    }

    sendRPCRequest(method, params) {
        return new Promise((resolve, reject) => {
            const requestData = JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: method,
                params: params
            });
            
            const options = {
                hostname: 'localhost',
                port: 4337,
                path: '/',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(requestData)
                },
                timeout: 5000
            };
            
            const req = http.request(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(data));
                    } catch {
                        resolve({ error: { message: 'Invalid JSON response' } });
                    }
                });
            });
            
            req.on('error', reject);
            req.on('timeout', () => {
                req.destroy();
                reject(new Error('Timeout'));
            });
            
            req.write(requestData);
            req.end();
        });
    }

    checkSourceCode() {
        console.log('\n5️⃣  CHECKING SOURCE CODE FOR SIGNATURE ISSUE:');
        
        const filesToCheck = [
            'src/validation/UserOperationValidator.ts',
            'src/executor/BundleExecutor.ts',
            'src/rpc/methods/eth_sendUserOperation.ts'
        ];
        
        filesToCheck.forEach(file => {
            const filePath = path.join(this.projectRoot, file);
            if (fs.existsSync(filePath)) {
                console.log(`\n📄 ${file}:`);
                const content = fs.readFileSync(filePath, 'utf8');
                
                // Check for signature-related code
                if (content.includes('signature') || content.includes('Signature')) {
                    console.log('   Contains signature handling');
                }
                
                if (content.includes('AA24')) {
                    console.log('   ⚠️  Contains AA24 error handling');
                }
                
                if (content.includes('simulateValidation')) {
                    console.log('   Contains simulateValidation call');
                }
                
                // Look for potential issues
                const lines = content.split('\n');
                lines.forEach((line, index) => {
                    if (line.includes('handleOps') || line.includes('executeBundle')) {
                        console.log(`   Line ${index + 1}: ${line.trim().substring(0, 100)}`);
                    }
                });
            } else {
                console.log(`❌ ${file} not found`);
            }
        });
    }
}

// Run the investigation
const investigator = new BundlerInvestigator();
investigator.run();
