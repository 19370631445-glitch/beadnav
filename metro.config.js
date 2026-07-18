const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// SDK 54 的依赖备份不属于源码，避免 Metro 将其中的 package.json 当作项目候选文件扫描。
config.resolver.blockList = [/[/\\]backups[/\\].*/];

module.exports = config;
