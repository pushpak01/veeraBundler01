#!/bin/bash

echo "🚀 Cleaning up local ABIs and migrating to @account-abstraction/contracts v0.8.0..."

# Remove local ABI files
echo "1. Removing local ABI files..."
rm -rf src/abis/
rm -rf dist/abis/

# Check for any remaining JSON imports
echo "2. Checking for remaining JSON imports..."
FILES_WITH_JSON=$(find src/ -name "*.ts" -type f -exec grep -l "\.json\|require.*\.json" {} \;)

if [ -n "$FILES_WITH_JSON" ]; then
    echo "⚠️  Found files with JSON imports:"
    echo "$FILES_WITH_JSON"
    echo "Please update these files to use @account-abstraction/contracts"
else
    echo "✅ No remaining JSON imports found!"
fi

# Update package.json if needed
echo "3. Checking package.json dependencies..."
if ! grep -q "@account-abstraction/contracts" package.json; then
    echo "⚠️  @account-abstraction/contracts not in package.json, adding..."
    npm install @account-abstraction/contracts@^0.8.0
fi

# Build the project
echo "4. Building project..."
npm run build

echo "✅ Cleanup complete! Your project now uses @account-abstraction/contracts v0.8.0"
echo ""
echo "📋 Next steps:"
echo "   1. Test your bundler: node dist/index.js"
echo "   2. Send a test UserOperation"
echo "   3. Check logs for v0.8.0 compatibility"
