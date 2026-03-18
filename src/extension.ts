import {
  Uri,
  FileType,
  commands,
  window,
  workspace,
  type ExtensionContext,
  type TextDocument,
  type TextEditor,
} from 'vscode';
import type {Config, PluginConfig, BuiltinsWithOptionalParams} from 'svgo';
import setText from './set-text.js';

// Plugin name lists derived from builtinPlugins — computed once on first command invocation.
// Node's built-in ES module cache ensures 'svgo' is loaded at most once per session.
let defaultPlugins: Set<string> | undefined;
let builtins: string[] | undefined;

async function getPluginLists(): Promise<{defaultPlugins: Set<string>; builtins: string[]}> {
  if (defaultPlugins && builtins) {
    return {defaultPlugins, builtins};
  }

  const {builtinPlugins} = await import('svgo');
  const presetDefault = builtinPlugins.find(p => p.name === 'preset-default');
  // Name of all plugins that are enabled/invoked by default.
  defaultPlugins = new Set(presetDefault?.plugins?.map(p => p.name));
  // Name of all builtin plugins, excluding presets.
  builtins = builtinPlugins.filter(p => !p.isPreset).map(p => p.name);

  return {defaultPlugins, builtins};
}

function isSvg({languageId, fileName}: TextDocument): boolean {
  return languageId === 'xml' && fileName.endsWith('.svg');
}

function isSupportedPlugin(plugin: string): plugin is keyof BuiltinsWithOptionalParams {
  const svgoConfig = workspace.getConfiguration('svgo');
  return svgoConfig.has(plugin);
}

async function getPluginConfig(): Promise<Config> {
  const svgoConfig = workspace.getConfiguration('svgo');
  const {defaultPlugins: dp, builtins: b} = await getPluginLists();

  // Use 'preset-default' plugin to override defaults
  // https://svgo.dev/docs/preset-default/
  const defaultPlugin: PluginConfig = {
    name: 'preset-default',
    params: {
      overrides: {},
    },
  };

  const otherPlugins: Array<keyof BuiltinsWithOptionalParams> = [];

  for (const plugin of b) {
    // If plugin is configured by workspace config
    if (!isSupportedPlugin(plugin)) {
      continue;
    }

    if (dp.has(plugin)) {
      defaultPlugin.params.overrides[plugin] = svgoConfig.get<boolean>(plugin);
    } else if (svgoConfig.get<boolean>(plugin)) {
      otherPlugins.push(plugin);
    }
  }

  const plugins = [defaultPlugin, ...otherPlugins];
  return {plugins};
}

async function getProjectConfig(): Promise<Config> {
  const workspaceFolder = workspace.workspaceFolders[0];
  if (!workspaceFolder?.uri) {
    return {};
  }

  try {
    const configFile = Uri.parse(`${workspaceFolder?.uri.fsPath}/svgo.config.js`);
    const stats = await workspace.fs.stat(configFile);
    if (stats.type !== FileType.File) {
      return {};
    }

    const {loadConfig} = await import('svgo');
    const projectConfig = await loadConfig(configFile.fsPath);
    return projectConfig;
  } catch (error: unknown) {
    console.error(error);
  }

  return {};
}

async function getConfig(config: Config): Promise<Config> {
  const {default: merge} = await import('lodash.merge');
  const pluginConfig = await getPluginConfig();
  const projectConfig = await getProjectConfig();

  return merge(pluginConfig, projectConfig, config);
}

async function processTextEditor(textEditor: TextEditor, config?: Config, cascadeConfig = true) {
  if (!isSvg(textEditor.document)) {
    return;
  }

  const finalConfig = cascadeConfig ? await getConfig(config) : config;
  const text = textEditor.document.getText();
  const {optimize} = await import('svgo');
  const {data} = optimize(text, finalConfig);
  await setText(data, textEditor);
}

async function minify() {
  if (!window.activeTextEditor) {
    return;
  }

  const config: Config = {
    js2svg: {
      pretty: false,
    },
  };

  try {
    await processTextEditor(window.activeTextEditor, config);
    await window.showInformationMessage('Minified current SVG file');
  } catch (error: unknown) {
    console.error(error);

    if (error instanceof Error) {
      await window.showErrorMessage(error.message);
    }
  }
}

async function format() {
  if (!window.activeTextEditor) {
    return;
  }

  const config: Config = {
    plugins: [],
    js2svg: {
      pretty: true,
    },
  };

  try {
    await processTextEditor(window.activeTextEditor, config, false);
    await window.showInformationMessage('Prettified current SVG file');
  } catch (error: unknown) {
    console.error(error);

    if (error instanceof Error) {
      await window.showErrorMessage(error.message);
    }
  }
}

export function activate(context: ExtensionContext) {
  context.subscriptions.push(
    commands.registerCommand('svgo.minify', minify),
    commands.registerCommand('svgo.format', format),
  );
}

export function deactivate() {}
