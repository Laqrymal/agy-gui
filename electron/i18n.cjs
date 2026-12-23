const STRINGS = {
  en: {
    // App & Tray menus
    'menu.settings': 'Settings…',
    'menu.edit': 'Edit',
    'menu.view': 'View',
    'menu.window': 'Window',
    'tray.tooltip': 'AGY — Antigravity Terminal',
    'tray.show': 'Show AGY',
    'tray.hide': 'Hide AGY',
    'tray.newSession': 'New Conversation',
    'tray.commandPalette': 'Command Palette…',
    'tray.inspector': 'Inspector',
    'tray.scope': 'Observatory Scope',
    'tray.diff': 'Git Diff',
    'tray.context': 'Context Window',
    'tray.usage': 'Account Usage',
    'tray.shortcuts': 'Keyboard Shortcuts',
    'tray.toggleLeft': 'Toggle Left Sidebar',
    'tray.toggleRight': 'Toggle Right Sidebar',
    'tray.quit': 'Quit AGY',
    'dialog.addWorkspace': 'Add Antigravity Workspace Folder',
    'dialog.openWith': 'Open With',
    'dialog.applications': 'Applications',

    // Context menus
    'ctx.open': 'Open',
    'ctx.openFolder': 'Open Folder',
    'ctx.openWith': 'Open With',
    'ctx.defaultSuffix': '(Default)',
    'ctx.other': 'Other…',
    'ctx.fileNotFound': 'File Not Found',
    'ctx.copyFilePath': 'Copy File Path',
    'ctx.copyFolderPath': 'Copy Enclosing Folder Path',
    'ctx.copyFileName': 'Copy File Name',
    'ctx.copyWorkspacePath': 'Copy Workspace Path',
    'ctx.showInFinder': 'Show in Finder',
    'ctx.showInFileManager': 'Show in File Manager',
    'ctx.openInBrowser': 'Open in Browser',
    'ctx.copyUrl': 'Copy URL',
    'ctx.copyLinkText': 'Copy Link Text',
    'ctx.copyImage': 'Copy Image',
    'ctx.saveImageAs': 'Save Image As…',
    'ctx.openImageInBrowser': 'Open Image in Browser',
    'ctx.copyImageUrl': 'Copy Image URL',
    'ctx.copy': 'Copy',
    'ctx.copySelection': 'Copy Selection',
    'ctx.quoteSelection': 'Quote Selection',
    'ctx.copyTex': 'Copy TeX',
    'ctx.copyTexDisplay': 'Copy TeX ($$…$$)',
    'ctx.copyTexInline': 'Copy TeX ($…$)',
    'ctx.quoteFormula': 'Quote Formula',
  },
  zh: {
    // App & Tray menus
    'menu.settings': '设置…',
    'menu.edit': '编辑',
    'menu.view': '显示',
    'menu.window': '窗口',
    'tray.tooltip': 'AGY — Antigravity 终端',
    'tray.show': '显示 AGY',
    'tray.hide': '隐藏 AGY',
    'tray.newSession': '新建对话',
    'tray.commandPalette': '命令面板…',
    'tray.inspector': '右侧检查器',
    'tray.scope': '观测台视图',
    'tray.diff': 'Git 差异',
    'tray.context': '上下文窗口',
    'tray.usage': '账户配额',
    'tray.shortcuts': '键盘快捷键',
    'tray.toggleLeft': '切换左侧栏',
    'tray.toggleRight': '切换右侧栏',
    'tray.quit': '退出 AGY',
    'dialog.addWorkspace': '添加 Antigravity 工作区文件夹',
    'dialog.openWith': '打开方式',
    'dialog.applications': '应用程序',

    // Context menus
    'ctx.open': '打开',
    'ctx.openFolder': '打开文件夹',
    'ctx.openWith': '打开方式',
    'ctx.defaultSuffix': '(默认)',
    'ctx.other': '其他…',
    'ctx.fileNotFound': '未找到文件',
    'ctx.copyFilePath': '拷贝文件路径',
    'ctx.copyFolderPath': '拷贝所在文件夹路径',
    'ctx.copyFileName': '拷贝文件名',
    'ctx.copyWorkspacePath': '拷贝工作区路径',
    'ctx.showInFinder': '在访达中显示',
    'ctx.showInFileManager': '在文件管理器中显示',
    'ctx.openInBrowser': '在浏览器中打开',
    'ctx.copyUrl': '拷贝链接',
    'ctx.copyLinkText': '拷贝链接文字',
    'ctx.copyImage': '拷贝图像',
    'ctx.saveImageAs': '图像存储为…',
    'ctx.openImageInBrowser': '在浏览器中打开图像',
    'ctx.copyImageUrl': '拷贝图像链接',
    'ctx.copy': '拷贝',
    'ctx.copySelection': '拷贝选中内容',
    'ctx.quoteSelection': '引用选中内容',
    'ctx.copyTex': '拷贝 TeX',
    'ctx.copyTexDisplay': '拷贝 TeX ($$…$$)',
    'ctx.copyTexInline': '拷贝 TeX ($…$)',
    'ctx.quoteFormula': '引用公式',
  },
};

let currentLocale = 'en';

function setLocale(next) {
  currentLocale = next === 'zh' ? 'zh' : 'en';
  return currentLocale;
}

function getLocale() {
  return currentLocale;
}

function t(key, locale = currentLocale) {
  const dict = STRINGS[locale] || STRINGS.en;
  return dict[key] ?? STRINGS.en[key] ?? key;
}

module.exports = { setLocale, getLocale, t };
