const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The web's plain modules (`@web/*`: the generated client, the event reducer, …) are imported as they are. They live
// outside this package, so what they import resolves from here: one copy of protobuf, and no need for web/node_modules.
const shared = path.resolve(__dirname, '../web/src/lib');
config.watchFolders = [...(config.watchFolders ?? []), shared];
config.resolver.resolveRequest = (context, name, platform) =>
	context.resolveRequest(
		context.originModulePath.startsWith(shared) && !name.startsWith('.') ? { ...context, originModulePath: path.join(__dirname, 'package.json') } : context,
		name,
		platform
	);

module.exports = config;
