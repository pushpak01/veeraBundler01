// compare-hashes.js
const { ethers } = require('ethers');

async function compare() {
    console.log("🔍 Comparing Client vs Bundler Hashes:");
    console.log("Client hash from logs:   0x960dc2d5ce4d73c696faf1bf5ec7b8f915850a6dd9e767625c7634584058820d");
    console.log("Bundler hash from logs:  0x131524c7ea973190731293d3eb00b41ca979a3bd1607fc73ed13da7709cf0e20");
    
    // Check if they're completely different
    const clientHash = "0x960dc2d5ce4d73c696faf1bf5ec7b8f915850a6dd9e767625c7634584058820d";
    const bundlerHash = "0x131524c7ea973190731293d3eb00b41ca979a3bd1607fc73ed13da7709cf0e20";
    
    console.log("\n📊 Hash Analysis:");
    console.log("Same hash?", clientHash === bundlerHash ? "✅ YES" : "❌ NO");
    console.log("Length match?", clientHash.length === bundlerHash.length ? "✅ YES" : "❌ NO");
    
    // Check if maybe one is EIP-712 hash and other is raw
    console.log("\n🔬 Byte comparison:");
    const clientBytes = ethers.getBytes(clientHash);
    const bundlerBytes = ethers.getBytes(bundlerHash);
    console.log("Client hash bytes:", clientBytes.length);
    console.log("Bundler hash bytes:", bundlerBytes.length);
    
    // Check first few bytes
    console.log("First 5 bytes of client:", Array.from(clientBytes.slice(0, 5)).map(b => b.toString(16).padStart(2, '0')).join(''));
    console.log("First 5 bytes of bundler:", Array.from(bundlerBytes.slice(0, 5)).map(b => b.toString(16).padStart(2, '0')).join(''));
}

compare().catch(console.error);
