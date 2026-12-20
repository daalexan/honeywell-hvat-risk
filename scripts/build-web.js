const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const srcDir = path.join(__dirname, '..', 'src');
const wwwDir = path.join(__dirname, '..', 'www');

fs.mkdirSync(wwwDir, { recursive: true });
fs.copyFileSync(path.join(srcDir, 'index.html'), path.join(wwwDir, 'index.html'));
fs.copyFileSync(path.join(srcDir, 'styles.css'), path.join(wwwDir, 'styles.css'));

execSync('npx esbuild src/app.js --bundle --platform=browser --outfile=www/app.js', {
  cwd: path.join(__dirname, '..'),
  stdio: 'inherit',
});
