/**
 * Skill Admin browser half: the sidebar Skills entry and the main management
 * panel. Intentionally a DSH hand-written single-file bundle loaded through
 * window.__ModuleLoader__: keep it in one file rather than splitting modules
 * or adding a build step, and never require any package other than `react`.
 * Styles render inside the component and use `--dsw-alias-*` theme tokens only.
 */
window.__ModuleLoader__.load({
  id: '@change98/dsh-skill-admin',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'skillAdmin'
    const EMPTY = []

    const zh = {
      panel: 'Skills',
      title: 'Skills',
      tabsLabel: 'Skills 视图',
      installedTab: '已安装',
      sourcesTab: '来源目录',
      refresh: '刷新',
      refreshing: '刷新中…',
      refreshChecking: '正在检查更新 {current}/{total}',
      refreshCount: '{current}/{total}',
      installSkill: '安装 skill',
      working: '进行中…',
      loading: '正在加载 Skill Admin…',
      loadFailedTitle: '未能加载 Skill Admin',
      retry: '重试',
      emptySkillsTitle: '还没有可管理的 skill',
      emptySkillsText: '把 skill 放进来源目录，或点击“安装 skill”从本地目录复制一份。',
      skillListLabel: 'Skill 列表',
      detailLabel: 'Skill 详情',
      versionUnknown: '版本未知',
      noDescription: '暂无描述。',
      factPath: '路径',
      factSource: '来源',
      factPolicy: '调用策略',
      policyManual: '仅 /name 手动调用',
      policyBoth: '模型与 /name 均可调用',
      policyModel: '仅模型调用',
      policyHidden: '不可调用',
      policyUnknown: '策略未声明',
      badgeManual: '仅手动',
      badgeAuto: '自动 {count}',
      badgeDisabled: '未启用',
      badgeAutoTitle: '在 {count} 个当前可见工作区自动运行 Hook',
      badgeManualTitle: '已启用但仅手动（/name）调用，或由全局默认可见',
      badgeDisabledTitle: '当前没有可见工作区启用此 skill，且全局默认未包含它',
      noHook: '无 hook',
      workspacesTitle: '工作区',
      workspacesHint: '未打开的工作区不显示该 skill，也不运行其 Hook。打开后可选择仅手动或自动；关闭 Hook 不隐藏 skill，仍可手动 /name 调用；关闭 skill 会同时关闭该工作区的自动 Hook。',
      noWorkspaces: '还没有 DSH 工作区。请先在 DSH 左侧栏创建工作区，再回来为它启用 skill。',
      skillSwitchAria: '在 {workspace} 中显示 {skill}',
      wsInheritedFrom: '继承自 {path} 的设置；切换会为此工作区创建单独规则。',
      wsGlobalDefault: '由全局默认（defaultSkills）可见；切换会为此工作区创建单独规则。',
      hookLabel: 'Hook',
      hookGroupAria: '{skill} 在 {workspace} 的 Hook 模式',
      hookManual: '仅手动',
      hookAuto: '自动',
      hookAutoHint: '自动：在工具调用后与回合结束时运行 hook；会以当前用户权限运行该 skill 的脚本（非沙箱）。',
      hookManualHint: '仅手动：不自动运行 hook，仍可用 /name 手动调用。',
      hookUnopened: '未打开：不显示此 skill，也不会运行 Hook。',
      versionWarnDetail: 'Hook 版本不匹配（{title}）：要求 {expected}，当前 {actual}。',
      deleteSkill: '删除 skill',
      deleteConfirmLabel: '确认删除 skill',
      deleteConfirmText: '将把 {name} 移到回收站 ~/.dsh/skill-admin/trash/，不会彻底删除；工作区中的“显示”开关保留；自动 Hook 设置会被移除，重新安装后默认为“仅手动”。',
      confirmDelete: '确认删除',
      deleting: '删除中…',
      cancel: '取消',
      sourcesIntro: '来源目录登记非官方 skill。移除来源只修改配置，不会删除磁盘文件。',
      addSourceTitle: '添加来源目录',
      addSourceHint: '目录必须已经存在；解析后不能与现有来源重复。',
      addSourceLabel: '目录路径',
      addSourcePlaceholder: '例如 ~/.dsh/skills 或 D:\\skills',
      addSource: '添加来源',
      adding: '添加中…',
      removeSource: '移除来源',
      removeSourceAria: '移除来源 {id}',
      sourceProtectedTag: '受保护',
      sourceProtected: 'DSH 原生读取的默认用户技能目录，已受保护，不能移除。',
      removeConfirmLabel: '确认移除来源',
      removeConfirmText: '从配置中移除来源 {id}？只会修改来源配置，不会删除磁盘上的任何文件。',
      confirmRemove: '确认移除',
      removing: '移除中…',
      sourceExists: '目录存在',
      sourceMissing: '目录不存在',
      sourceRank: '优先级 {rank}',
      sourceSkillCount: '{count} 个 skill',
      sourceShadowedCount: '被遮蔽 {count}',
      sourceErrors: '错误',
      sourceWarnings: '警告',
      sourceEmptyTitle: '还没有来源目录',
      sourceEmptyText: '添加一个来源目录后即可登记 skill。',
      requestedPathLabel: '配置路径',
      installTitle: '安装 skill',
      installHint: '从本机已有的 skill 目录复制到目标来源。目录需包含有效的 SKILL.md；已存在的同名 skill 默认不覆盖。',
      installLocalPath: '本地 skill 目录',
      installPathPlaceholder: '例如 D:\\my-skills\\my-skill 或 ~/my-skills/my-skill',
      installTargetSource: '目标来源',
      installSourceOption: '{id} — {path}',
      installNoSources: '没有可用来源，请先在“来源目录”标签页添加来源。',
      installReplace: '覆盖同名 skill（旧版本会移动到回收站，不会彻底删除）',
      installSubmit: '安装',
      installing: '安装中…',
      installPathRequired: '请输入本地 skill 目录的路径。',
      installSourceRequired: '请选择目标来源。',
      installedNotice: '已安装 {name}。',
      installedReplacedNotice: '已安装 {name}，旧版本已移动到回收站。',
      installedReplacedNoticePath: '已安装 {name}；旧版本已移动到回收站：{path}。',
      deletedNotice: '已删除 {name}，已移动到回收站 ~/.dsh/skill-admin/trash/。工作区显示开关保留；自动 Hook 设置已移除，重新安装后默认为“仅手动”。',
      deletedNoticePath: '已删除 {name}，已移动到回收站：{path}。工作区显示开关保留；自动 Hook 设置已移除，重新安装后默认为“仅手动”。',
      sourceAdded: '已添加来源目录。',
      sourceRemoved: '已移除来源 {id}。',
      sourcePathRequired: '请输入来源目录的路径。',
      upstreamSectionTitle: '上游与更新',
      upstreamSectionHint: '来源只保存在配置中；只有手动点击“刷新”“检查更新”或“更新”时才会联网。',
      upstreamLabel: '上游来源',
      upstreamNotSet: '未设置（本地自维护，不检查更新）',
      upstreamBaseline: '基线版本 {version}',
      checkUpdates: '检查更新',
      checkingUpdates: '检查中…',
      updateToVersion: '更新到 {version}',
      updateToLatestCommit: '更新到新提交',
      setUpstream: '设置来源…',
      editUpstream: '编辑来源',
      removeUpstream: '移除来源',
      removingUpstream: '移除中…',
      checkUpdatesUnavailableTitle: '请先设置上游来源',
      updateNeverChecked: '尚未检查更新。',
      updateUpToDate: '已是最新（{version}）',
      updateAvailableVersions: '发现新版本 {current} → {latest}',
      updateAvailableSameVersion: '上游内容有变化（版本号未变）',
      updateCheckedAt: '检查于 {time}',
      updateErrorStatus: '检查更新失败：{message} 请点击“检查更新”重试。',
      updateLocalModified: '本地已修改（自上次设置/更新后）',
      updateAdapterWarning: '更新后 Hook 将暂停：adapter 仅适配 {expected}，当前上游为 {latest}，待适配后启用',
      upstreamFormAddTitle: '设置上游来源',
      upstreamFormEditTitle: '编辑上游来源',
      upstreamFormHint: '保存后会记录当前本地版本为基线；只有手动点击“刷新”“检查更新”或“更新”时才会联网。',
      upstreamKindLabel: '来源类型',
      upstreamKindGithub: 'GitHub 仓库',
      upstreamKindSkillsSh: 'skills.sh',
      upstreamKindClawhub: 'ClawHub',
      upstreamOwnerLabel: '所有者（owner）',
      upstreamOwnerPlaceholder: '例如 pbakaus',
      upstreamRepoLabel: '仓库（repo）',
      upstreamRepoPlaceholder: '例如 impeccable',
      upstreamSubdirLabel: '子目录（选填）',
      upstreamSubdirPlaceholder: '例如 .dsh/skills/impeccable 或 skills/ppt-master',
      upstreamRefLabel: '分支/标签/提交（选填）',
      upstreamRefPlaceholder: '留空跟踪默认分支',
      upstreamSourceLabel: '来源（owner/repo）',
      upstreamSourcePlaceholder: '例如 pbakaus/impeccable',
      upstreamSkillIdLabel: 'Skill ID',
      upstreamSkillIdPlaceholder: '例如 impeccable',
      upstreamSlugLabel: 'Slug',
      upstreamSlugPlaceholder: '例如 impeccable',
      upstreamClawhubOwnerLabel: '所有者（owner，选填）',
      upstreamClawhubOwnerPlaceholder: '例如 someone',
      upstreamOwnerRequired: '请填写 owner。',
      upstreamRepoRequired: '请填写 repo。',
      upstreamSourceRequired: '请填写来源（owner/repo）。',
      upstreamSourceFormat: '来源格式应为 owner/repo。',
      upstreamSkillIdRequired: '请填写 Skill ID。',
      upstreamSlugRequired: '请填写 slug。',
      saveUpstream: '保存',
      savingUpstream: '保存中…',
      upstreamSavedNotice: '已设置上游来源',
      upstreamRemovedNotice: '已移除上游来源',
      updateConfirmTitle: '更新 skill',
      updateConfirmSource: '来源：{source}',
      updateConfirmVersions: '当前 {current} → 更新后 {latest}',
      updateConfirmLocalModified: '本地已修改：旧版本（含本地修改）会一并移入回收站，可回退。',
      updateConfirmTrashNote: '旧版本会移入回收站，可回退',
      updateConfirmSubmit: '更新',
      updating: '更新中…',
      updatedNotice: '已更新到 {version}。',
      updatedNoticePath: '已更新到 {version}，旧版本已移入回收站：{path}',
      badgeUpdate: '有更新',
      badgeUpdateTitle: '上游有可用更新',
      errorUnauthorized: '无法访问 Skill Admin API：未授权或会话已失效（401）。请重新登录 DSH 后重试。',
      errorNotFound: '无法访问 Skill Admin API（404）：请确认 Skill Admin v2 插件已安装并启用，然后刷新页面。',
      errorHttp: '请求失败（HTTP {status}）。',
      errorNetwork: '无法连接 Skill Admin API：网络请求失败。请确认 DSH 正在运行，然后重试。',
      errorBadResponse: 'Skill Admin API 返回了无法识别的响应。',
      errorUnknown: '操作失败，请重试。',
      codeInvalidRequest: '请求参数无效。',
      codeUnknownAction: '未知操作。',
      codeSkillNotFound: '找不到该 skill。',
      codeSkillNotEnabled: '该 skill 未在此工作区启用。',
      codeAdapterNotFound: '该 skill 没有可用的 hook adapter。',
      codeWorkspaceRequired: '需要指定工作区。',
      codeSourceNotFound: '找不到该来源。',
      codeSourceExists: '来源已存在。',
      codeSourceDuplicate: '来源目录与现有来源重复。',
      codeSourceInvalid: '来源目录无效或不存在。',
      codeConfigUnavailable: '配置当前不可写，请稍后重试。',
      codeAlreadyExists: '目标来源中已存在同名 skill；如需替换，请勾选“覆盖同名 skill”。',
      codeInstallInvalid: '安装失败：目录无效、缺少 SKILL.md、包含符号链接或超出大小限制。',
      codeProtectedPath: '目标路径受保护，无法修改。',
      codeProtectedSource: '该来源是 DSH 原生读取的默认用户技能目录，已受保护，不能移除。',
      codeWriteFailed: '写入失败，请检查磁盘权限或稍后重试。',
      codeUpstreamInvalid: '上游来源无效，请检查字段格式。',
      codeUpstreamMissing: '该 skill 尚未设置上游来源。',
      codeUpstreamNotFound: '找不到上游仓库或该 skill 的发布条目。',
      codeUpstreamUnsupported: '该上游来源暂不支持（例如文件过多、快照被截断或包含符号链接）。',
      codeUpstreamRateLimited: '上游请求被限流；请设置 GITHUB_TOKEN 并重启 DSH 后重试。',
      codeUpstreamUnreachable: '无法连接上游来源，请检查网络后重试。',
      codeSnapshotInvalid: '上游快照校验失败，未做任何修改。',
      codeUpdateUnavailable: '当前已是最新，无需更新。',
    }

    const en = {
      panel: 'Skills',
      title: 'Skills',
      tabsLabel: 'Skills views',
      installedTab: 'Installed',
      sourcesTab: 'Sources',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      refreshChecking: 'Checking for updates {current}/{total}',
      refreshCount: '{current}/{total}',
      installSkill: 'Install skill',
      working: 'Working…',
      loading: 'Loading Skill Admin…',
      loadFailedTitle: 'Could not load Skill Admin',
      retry: 'Retry',
      emptySkillsTitle: 'No skills to manage yet',
      emptySkillsText: 'Add a skill to a source folder, or use “Install skill” to copy one from a local folder.',
      skillListLabel: 'Skills',
      detailLabel: 'Skill details',
      versionUnknown: 'version unknown',
      noDescription: 'No description.',
      factPath: 'Path',
      factSource: 'Source',
      factPolicy: 'Invocation policy',
      policyManual: 'Manual /name only',
      policyBoth: 'Model and manual /name',
      policyModel: 'Model invocation only',
      policyHidden: 'Not invocable',
      policyUnknown: 'Policy not declared',
      badgeManual: 'Manual only',
      badgeAuto: 'Auto {count}',
      badgeDisabled: 'Not enabled',
      badgeAutoTitle: 'Hook runs automatically in {count} visible workspace(s)',
      badgeManualTitle: 'Enabled for manual /name only, or visible through the global default',
      badgeDisabledTitle: 'No visible workspace has this skill enabled and it is not in the global default',
      noHook: 'No hook',
      workspacesTitle: 'Workspaces',
      workspacesHint: 'Workspaces where this skill is off do not show it and do not run its hook. Once on, choose Manual only or Auto. Turning the hook off keeps the skill visible and manual /name invocation working; turning the skill off also turns off automatic hooks for that workspace.',
      noWorkspaces: 'No DSH workspaces yet. Create one in the DSH sidebar first, then come back to enable skills for it.',
      skillSwitchAria: 'Show {skill} in {workspace}',
      wsInheritedFrom: 'Inherited from {path}; switching creates a separate rule for this workspace.',
      wsGlobalDefault: 'Visible via the global default (defaultSkills); switching creates a separate rule for this workspace.',
      hookLabel: 'Hook',
      hookGroupAria: 'Hook mode for {skill} in {workspace}',
      hookManual: 'Manual only',
      hookAuto: 'Auto',
      hookAutoHint: 'Auto: run the hook after tool calls and at turn end; this runs the skill’s scripts with your user permissions (unsandboxed).',
      hookManualHint: 'Manual only: the hook does not run automatically; /name still works.',
      hookUnopened: 'Not enabled: this skill is hidden here and its hook will not run.',
      versionWarnDetail: 'Hook version mismatch ({title}): expected {expected}, installed {actual}.',
      deleteSkill: 'Delete skill',
      deleteConfirmLabel: 'Confirm skill deletion',
      deleteConfirmText: 'This moves {name} to the trash at ~/.dsh/skill-admin/trash/; it is not permanently deleted. Workspace visibility switches are kept. Automatic hook settings are removed, so after reinstalling the skill is manual-only by default.',
      confirmDelete: 'Delete',
      deleting: 'Deleting…',
      cancel: 'Cancel',
      sourcesIntro: 'Sources register non-official skills. Removing a source changes configuration only and never deletes files on disk.',
      addSourceTitle: 'Add a source folder',
      addSourceHint: 'The folder must already exist and must not resolve to an existing source.',
      addSourceLabel: 'Folder path',
      addSourcePlaceholder: 'e.g. ~/.dsh/skills or D:\\skills',
      addSource: 'Add source',
      adding: 'Adding…',
      removeSource: 'Remove source',
      removeSourceAria: 'Remove source {id}',
      sourceProtectedTag: 'Protected',
      sourceProtected: 'This is the default user skills folder read natively by DSH; it is protected and cannot be removed.',
      removeConfirmLabel: 'Confirm source removal',
      removeConfirmText: 'Remove source {id} from configuration? This changes configuration only and does not delete any files on disk.',
      confirmRemove: 'Remove',
      removing: 'Removing…',
      sourceExists: 'Folder exists',
      sourceMissing: 'Folder missing',
      sourceRank: 'Rank {rank}',
      sourceSkillCount: '{count} skill(s)',
      sourceShadowedCount: 'Shadowed {count}',
      sourceErrors: 'Errors',
      sourceWarnings: 'Warnings',
      sourceEmptyTitle: 'No sources yet',
      sourceEmptyText: 'Add a source folder to register skills.',
      requestedPathLabel: 'Configured path',
      installTitle: 'Install skill',
      installHint: 'Copy an existing local skill folder into a target source. The folder must contain a valid SKILL.md. Existing skills with the same name are kept unless you choose to replace them.',
      installLocalPath: 'Local skill folder',
      installPathPlaceholder: 'e.g. D:\\my-skills\\my-skill or ~/my-skills/my-skill',
      installTargetSource: 'Target source',
      installSourceOption: '{id} — {path}',
      installNoSources: 'No sources available. Add one in the Sources tab first.',
      installReplace: 'Replace an existing skill with the same name (the old version moves to trash; nothing is permanently deleted)',
      installSubmit: 'Install',
      installing: 'Installing…',
      installPathRequired: 'Enter the local skill folder path.',
      installSourceRequired: 'Choose a target source.',
      installedNotice: 'Installed {name}.',
      installedReplacedNotice: 'Installed {name}; the previous version was moved to trash.',
      installedReplacedNoticePath: 'Installed {name}; the previous version was moved to the trash at {path}.',
      deletedNotice: 'Deleted {name}; it was moved to the trash at ~/.dsh/skill-admin/trash/. Workspace visibility switches are kept; automatic hook settings were removed, so reinstalling the skill defaults to manual-only.',
      deletedNoticePath: 'Deleted {name}; it was moved to the trash at {path}. Workspace visibility switches are kept; automatic hook settings were removed, so reinstalling the skill defaults to manual-only.',
      sourceAdded: 'Source folder added.',
      sourceRemoved: 'Removed source {id}.',
      sourcePathRequired: 'Enter a source folder path.',
      upstreamSectionTitle: 'Upstream & updates',
      upstreamSectionHint: 'Sources are stored in configuration only; network access happens only when you manually click “Refresh”, “Check for updates”, or “Update”.',
      upstreamLabel: 'Upstream source',
      upstreamNotSet: 'Not set (locally maintained; updates are not checked)',
      upstreamBaseline: 'Baseline {version}',
      checkUpdates: 'Check for updates',
      checkingUpdates: 'Checking…',
      updateToVersion: 'Update to {version}',
      updateToLatestCommit: 'Update to latest commit',
      setUpstream: 'Set source…',
      editUpstream: 'Edit source',
      removeUpstream: 'Remove source',
      removingUpstream: 'Removing…',
      checkUpdatesUnavailableTitle: 'Set an upstream source first',
      updateNeverChecked: 'Updates have not been checked yet.',
      updateUpToDate: 'Up to date ({version})',
      updateAvailableVersions: 'New version available {current} → {latest}',
      updateAvailableSameVersion: 'Upstream content changed (version number unchanged)',
      updateCheckedAt: 'checked at {time}',
      updateErrorStatus: 'Update check failed: {message} Click “Check for updates” to retry.',
      updateLocalModified: 'Modified locally (since it was last set or updated)',
      updateAdapterWarning: 'After updating, the hook will be paused: the adapter only supports {expected}, upstream is {latest}; it will resume once the adapter is updated',
      upstreamFormAddTitle: 'Set upstream source',
      upstreamFormEditTitle: 'Edit upstream source',
      upstreamFormHint: 'Saving records the current local version as the baseline; network access happens only when you manually click “Refresh”, “Check for updates”, or “Update”.',
      upstreamKindLabel: 'Source type',
      upstreamKindGithub: 'GitHub repository',
      upstreamKindSkillsSh: 'skills.sh',
      upstreamKindClawhub: 'ClawHub',
      upstreamOwnerLabel: 'Owner',
      upstreamOwnerPlaceholder: 'e.g. pbakaus',
      upstreamRepoLabel: 'Repository',
      upstreamRepoPlaceholder: 'e.g. impeccable',
      upstreamSubdirLabel: 'Subdirectory (optional)',
      upstreamSubdirPlaceholder: 'e.g. .dsh/skills/impeccable or skills/ppt-master',
      upstreamRefLabel: 'Branch / tag / commit (optional)',
      upstreamRefPlaceholder: 'Leave empty to track the default branch',
      upstreamSourceLabel: 'Source (owner/repo)',
      upstreamSourcePlaceholder: 'e.g. pbakaus/impeccable',
      upstreamSkillIdLabel: 'Skill ID',
      upstreamSkillIdPlaceholder: 'e.g. impeccable',
      upstreamSlugLabel: 'Slug',
      upstreamSlugPlaceholder: 'e.g. impeccable',
      upstreamClawhubOwnerLabel: 'Owner (optional)',
      upstreamClawhubOwnerPlaceholder: 'e.g. someone',
      upstreamOwnerRequired: 'Enter the owner.',
      upstreamRepoRequired: 'Enter the repository name.',
      upstreamSourceRequired: 'Enter the source (owner/repo).',
      upstreamSourceFormat: 'Source must be in owner/repo format.',
      upstreamSkillIdRequired: 'Enter the Skill ID.',
      upstreamSlugRequired: 'Enter the slug.',
      saveUpstream: 'Save',
      savingUpstream: 'Saving…',
      upstreamSavedNotice: 'Upstream source set.',
      upstreamRemovedNotice: 'Upstream source removed.',
      updateConfirmTitle: 'Update skill',
      updateConfirmSource: 'Source: {source}',
      updateConfirmVersions: 'Current {current} → after update {latest}',
      updateConfirmLocalModified: 'Modified locally: the old version (including your local changes) will be moved to the trash and can be restored.',
      updateConfirmTrashNote: 'The old version will be moved to the trash and can be restored',
      updateConfirmSubmit: 'Update',
      updating: 'Updating…',
      updatedNotice: 'Updated to {version}.',
      updatedNoticePath: 'Updated to {version}; the old version was moved to the trash at {path}',
      badgeUpdate: 'Update',
      badgeUpdateTitle: 'An upstream update is available',
      errorUnauthorized: 'Could not reach the Skill Admin API: unauthorized or session expired (401). Sign in to DSH again and retry.',
      errorNotFound: 'Could not reach the Skill Admin API (404). Make sure the Skill Admin v2 plugin is installed and enabled, then refresh the page.',
      errorHttp: 'Request failed (HTTP {status}).',
      errorNetwork: 'Could not reach the Skill Admin API: network request failed. Make sure DSH is running, then retry.',
      errorBadResponse: 'The Skill Admin API returned an unrecognized response.',
      errorUnknown: 'The operation failed. Please try again.',
      codeInvalidRequest: 'Invalid request parameters.',
      codeUnknownAction: 'Unknown action.',
      codeSkillNotFound: 'Skill not found.',
      codeSkillNotEnabled: 'This skill is not enabled in this workspace.',
      codeAdapterNotFound: 'This skill has no hook adapter.',
      codeWorkspaceRequired: 'A workspace is required.',
      codeSourceNotFound: 'Source not found.',
      codeSourceExists: 'The source already exists.',
      codeSourceDuplicate: 'The source folder duplicates an existing source.',
      codeSourceInvalid: 'The source folder is invalid or does not exist.',
      codeConfigUnavailable: 'Configuration cannot be written right now. Try again later.',
      codeAlreadyExists: 'A skill with this name already exists in the target source. Choose “Replace an existing skill” to replace it.',
      codeInstallInvalid: 'Install failed: the folder is invalid, lacks SKILL.md, contains symbolic links, or exceeds the size limits.',
      codeProtectedPath: 'The target path is protected and cannot be changed.',
      codeProtectedSource: 'This source is the default user skills folder read natively by DSH; it is protected and cannot be removed.',
      codeWriteFailed: 'Write failed. Check disk permissions or try again later.',
      codeUpstreamInvalid: 'The upstream source is invalid; check the field formats.',
      codeUpstreamMissing: 'This skill has no upstream source yet.',
      codeUpstreamNotFound: 'The upstream repository or release could not be found.',
      codeUpstreamUnsupported: 'This upstream source is not supported (for example, too many files, a truncated snapshot, or symbolic links).',
      codeUpstreamRateLimited: 'The upstream request was rate limited; set GITHUB_TOKEN and restart DSH, then retry.',
      codeUpstreamUnreachable: 'Could not reach the upstream source; check your network and retry.',
      codeSnapshotInvalid: 'The upstream snapshot failed validation; nothing was changed.',
      codeUpdateUnavailable: 'This skill is already up to date; no update is needed.',
    }

    const ERROR_CODE_KEYS = {
      'invalid-request': 'codeInvalidRequest',
      'unknown-action': 'codeUnknownAction',
      'skill-not-found': 'codeSkillNotFound',
      'skill-not-enabled': 'codeSkillNotEnabled',
      'adapter-not-found': 'codeAdapterNotFound',
      'workspace-required': 'codeWorkspaceRequired',
      'source-not-found': 'codeSourceNotFound',
      'source-exists': 'codeSourceExists',
      'source-duplicate': 'codeSourceDuplicate',
      'source-invalid': 'codeSourceInvalid',
      'config-unavailable': 'codeConfigUnavailable',
      'already-exists': 'codeAlreadyExists',
      'install-invalid': 'codeInstallInvalid',
      'protected-path': 'codeProtectedPath',
      'protected-source': 'codeProtectedSource',
      'write-failed': 'codeWriteFailed',
      'upstream-invalid': 'codeUpstreamInvalid',
      'upstream-missing': 'codeUpstreamMissing',
      'upstream-not-found': 'codeUpstreamNotFound',
      'upstream-unsupported': 'codeUpstreamUnsupported',
      'upstream-rate-limited': 'codeUpstreamRateLimited',
      'upstream-unreachable': 'codeUpstreamUnreachable',
      'snapshot-invalid': 'codeSnapshotInvalid',
      'update-unavailable': 'codeUpdateUnavailable',
    }

    function fallbackTranslate(key) {
      if (Object.prototype.hasOwnProperty.call(zh, key)) return zh[key]
      if (Object.prototype.hasOwnProperty.call(en, key)) return en[key]
      return key
    }

    function format(text, vars) {
      return String(text).replace(/\{(\w+)\}/g, function (match, key) {
        return vars && Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
      })
    }

    function tf(t, key, vars) {
      return format(t(key), vars)
    }

    function asArray(value) {
      return Array.isArray(value) ? value : EMPTY
    }

    /** Match the Host's matchKey(): slashes normalized, trailing slashes dropped, lower-cased on win32. */
    function workspaceKey(path, platform) {
      let key = String(path == null ? '' : path).replace(/\\/g, '/').replace(/\/+$/, '')
      if (platform === 'win32') key = key.toLowerCase()
      return key
    }

    function selectWorkspaceItems(snapshot) {
      return snapshot && snapshot.items !== undefined ? snapshot.items : EMPTY
    }

    function useFallbackWorkspaces(selector) {
      return selector({ items: EMPTY })
    }

    function ruleContainsKey(ruleKey, wsKey) {
      if (ruleKey === wsKey) return true
      const prefix = ruleKey === '' ? '/' : ruleKey + '/'
      return wsKey.indexOf(prefix) === 0
    }

    /** Longest matching workspace rule (same prefix semantics as the Host's matchWorkspaceRule). */
    function effectiveRule(rules, path, platform) {
      if (typeof path !== 'string' || path.length === 0) return null
      const wsKey = workspaceKey(path, platform)
      let best = null
      let bestLen = -1
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i]
        if (!rule || typeof rule !== 'object') continue
        const raw = typeof rule.key === 'string' ? rule.key : (typeof rule.path === 'string' ? rule.path : '')
        if (!raw) continue
        const ruleKey = workspaceKey(raw, platform)
        if (!ruleContainsKey(ruleKey, wsKey)) continue
        if (ruleKey.length > bestLen) {
          best = rule
          bestLen = ruleKey.length
        }
      }
      return best
    }

    /**
     * Nest the flat WorkspaceView items by strict path containment (D-019).
     * Uses workspaceKey() for separator/trailing-slash/win32 normalization.
     * A parent must be a strict segment ancestor (childKey starts with
     * parentKey + '/'), the longest one wins, and ties go to the earliest item.
     * Items without a path, and duplicate keys, are never their own parent;
     * every item is kept exactly once. Parent keys are strictly shorter than
     * child keys, so the parent links cannot form a cycle.
     */
    function buildWorkspaceTree(items, platform) {
      const list = Array.isArray(items) ? items : EMPTY
      const nodes = list.map(function (ws, index) {
        return { ws: ws, index: index, children: [] }
      })
      const keys = list.map(function (ws) {
        return ws && typeof ws.path === 'string' && ws.path ? workspaceKey(ws.path, platform) : ''
      })
      const parents = []
      for (let i = 0; i < nodes.length; i++) {
        const childKey = keys[i]
        let best = -1
        let bestLen = -1
        if (childKey) {
          for (let j = 0; j < nodes.length; j++) {
            if (j === i) continue
            const parentKey = keys[j]
            if (!parentKey || parentKey === childKey) continue
            if (!childKey.startsWith(parentKey + '/')) continue
            if (parentKey.length > bestLen) {
              best = j
              bestLen = parentKey.length
            }
          }
        }
        parents.push(best)
      }
      const roots = []
      for (let i = 0; i < nodes.length; i++) {
        const parent = parents[i]
        if (parent === -1) roots.push(nodes[i])
        else nodes[parent].children.push(nodes[i])
      }
      return roots
    }

    function pathBasename(path) {
      const text = String(path == null ? '' : path).replace(/[\\/]+$/, '')
      const index = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
      return index >= 0 ? text.slice(index + 1) : text
    }

    function workspaceTitle(ws) {
      if (!ws || typeof ws !== 'object') return ''
      if (typeof ws.title === 'string' && ws.title.trim()) return ws.title
      const base = typeof ws.path === 'string' ? pathBasename(ws.path) : ''
      if (base) return base
      if (typeof ws.path === 'string' && ws.path) return ws.path
      if (typeof ws.workspaceId === 'string') return ws.workspaceId
      return ''
    }

    function allowHasSkill(allow, name) {
      if (allow === '*') return true
      return Array.isArray(allow) && allow.indexOf(name) !== -1
    }

    function effectiveAllow(rule, config) {
      return rule ? rule.skills : (config ? config.defaultSkills : undefined)
    }

    function visibleForRule(rule, config, name) {
      return allowHasSkill(effectiveAllow(rule, config), name)
    }

    function globalVisibleFor(config, name) {
      return allowHasSkill(config ? config.defaultSkills : undefined, name)
    }

    function autoForRule(rule, config, name, adapters) {
      if (!visibleForRule(rule, config, name)) return false
      if (!rule || !Array.isArray(rule.autoHooks) || rule.autoHooks.indexOf(name) === -1) return false
      if (!config || config.hooksEnabled !== true) return false
      if (!Array.isArray(adapters) || adapters.length === 0) return false
      return adapters.every(function (adapter) { return adapter && adapter.configEnabled === true })
    }

    function adaptersForSkill(adapters, name) {
      return adapters.filter(function (adapter) { return adapter && adapter.skill === name })
    }

    function policyLabel(t, policy) {
      if (!policy || typeof policy !== 'object') return t('policyUnknown')
      if (typeof policy.modelInvocable !== 'boolean' && typeof policy.userInvocable !== 'boolean') return t('policyUnknown')
      const model = policy.modelInvocable === true
      const user = policy.userInvocable === true
      if (model && user) return t('policyBoth')
      if (model) return t('policyModel')
      if (user) return t('policyManual')
      return t('policyHidden')
    }

    function skillMetaText(t, skill) {
      const parts = [skill && skill.version ? 'v' + String(skill.version) : t('versionUnknown')]
      if (skill && (skill.sourceLabel || skill.sourceId)) parts.push(String(skill.sourceLabel || skill.sourceId))
      return parts.join(' · ')
    }

    /** Human-readable upstream summary per design §7.1 (never exposes fingerprints or digests). */
    function upstreamSummaryText(t, upstream) {
      if (!upstream || typeof upstream !== 'object') return t('upstreamNotSet')
      if (upstream.kind === 'github') {
        const owner = upstream.owner != null ? String(upstream.owner) : ''
        const repo = upstream.repo != null ? String(upstream.repo) : ''
        let text = owner + '/' + repo
        if (upstream.ref) text += '@' + String(upstream.ref)
        if (upstream.subdir) text += ' · ' + String(upstream.subdir)
        return text || t('upstreamNotSet')
      }
      if (upstream.kind === 'skills-sh') {
        const source = upstream.source != null ? String(upstream.source) : ''
        const skillId = upstream.skillId != null ? String(upstream.skillId) : ''
        return source + ' · ' + skillId
      }
      if (upstream.kind === 'clawhub') {
        return upstream.slug != null ? String(upstream.slug) : ''
      }
      return upstream.kind ? String(upstream.kind) : t('upstreamNotSet')
    }

    function versionOrDash(value) {
      return value != null && String(value) !== '' ? String(value) : '—'
    }

    function padClockPart(value) {
      return value < 10 ? '0' + value : String(value)
    }

    /** Local HH:mm for update.checkedAt; empty string when absent/invalid. */
    function checkedTimeText(value) {
      if (typeof value !== 'string' || !value) return ''
      const date = new Date(value)
      if (!date || typeof date.getTime !== 'function' || isNaN(date.getTime())) return ''
      return padClockPart(date.getHours()) + ':' + padClockPart(date.getMinutes())
    }

    function sourceOptionLabel(t, source) {
      const id = source && source.id != null ? String(source.id) : ''
      const path = source && source.path != null ? String(source.path) : ''
      let label = tf(t, 'installSourceOption', { id: id, path: path })
      if (source && source.exists === false) label += ' (' + t('sourceMissing') + ')'
      return label
    }

    function describeFailure(failure, t) {
      if (!failure) return t('errorUnknown')
      if (failure.code === 'network') return t('errorNetwork')
      const code = typeof failure.code === 'string' ? failure.code : ''
      const hintKey = code && Object.prototype.hasOwnProperty.call(ERROR_CODE_KEYS, code) ? ERROR_CODE_KEYS[code] : ''
      const hint = hintKey ? t(hintKey) : ''
      const raw = typeof failure.message === 'string' ? failure.message.trim() : ''
      if (!hint && !raw) {
        const status = typeof failure.status === 'number' ? failure.status : 0
        if (status === 401 || status === 403) return t('errorUnauthorized')
        if (status === 404) return t('errorNotFound')
        if (failure.httpOk) return t('errorBadResponse')
        if (status) return tf(t, 'errorHttp', { status: status })
        return t('errorUnknown')
      }
      if (hint && raw && raw !== hint) return hint + ' ' + raw
      return raw || hint
    }

    async function requestJson(path, options) {
      const init = Object.assign({
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      }, options || {})
      let res
      try {
        res = await fetch(path, init)
      } catch (error) {
        return { ok: false, code: 'network', message: null, status: 0, httpOk: false }
      }
      let text = ''
      try {
        text = await res.text()
      } catch (error) {
        text = ''
      }
      let data = null
      if (text) {
        try {
          data = JSON.parse(text)
        } catch (error) {
          data = null
        }
      }
      if (res.ok && data && data.ok === true) {
        if (data.state && typeof data.state === 'object') {
          return { ok: true, state: data.state, result: data.result }
        }
        return { ok: false, code: 'bad-response', message: null, status: res.status, httpOk: true }
      }
      const err = data && data.ok === false && data.error && typeof data.error === 'object' ? data.error : null
      return {
        ok: false,
        code: err && typeof err.code === 'string' ? err.code : null,
        message: err && typeof err.message === 'string' ? err.message : null,
        status: typeof res.status === 'number' ? res.status : 0,
        httpOk: !!res.ok,
      }
    }

    function SvgIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 16
      const style = Object.assign({ display: 'block', flex: 'none' }, props.style || {})
      return h('svg', {
        viewBox: props.viewBox || '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: props.strokeWidth || 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
        className: props.className,
        style: style,
      }, props.children)
    }

    function SkillGlyph(props) {
      return h(SvgIcon, { size: props.size || 20, strokeWidth: 1.7 }, [
        h('path', { key: 'a', d: 'm12 3 8.5 4.5L12 12 3.5 7.5 12 3Z' }),
        h('path', { key: 'b', d: 'm4 12 8 4.2 8-4.2' }),
        h('path', { key: 'c', d: 'm4 16.5 8 4.2 8-4.2' }),
      ])
    }

    function IconRefresh(props) {
      return h(SvgIcon, { size: props.size || 16, className: props.className }, [
        h('path', { key: 'a', d: 'M20 12a8 8 0 1 1-2.35-5.65' }),
        h('path', { key: 'b', d: 'M20 4v5h-5' }),
      ])
    }

    function IconPlus(props) {
      return h(SvgIcon, { size: props.size || 16, className: props.className }, [
        h('path', { key: 'a', d: 'M12 5v14' }),
        h('path', { key: 'b', d: 'M5 12h14' }),
      ])
    }

    function IconTrash(props) {
      return h(SvgIcon, { size: props.size || 14, className: props.className }, [
        h('path', { key: 'a', d: 'M4 7h16' }),
        h('path', { key: 'b', d: 'M9 7V5h6v2' }),
        h('path', { key: 'c', d: 'm7 7 1 12h8l1-12' }),
        h('path', { key: 'd', d: 'M10 11v5' }),
        h('path', { key: 'e', d: 'M14 11v5' }),
      ])
    }

    function IconAlert(props) {
      return h(SvgIcon, { size: props.size || 16, className: props.className }, [
        h('path', { key: 'a', d: 'M12 3.5 21 19.5H3L12 3.5Z' }),
        h('path', { key: 'b', d: 'M12 9.5v4.5' }),
        h('path', { key: 'c', d: 'M12 16.8v0.2' }),
      ])
    }

    function IconCheckCircle(props) {
      return h(SvgIcon, { size: props.size || 16, className: props.className }, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 9 }),
        h('path', { key: 'b', d: 'm8.2 12.2 2.5 2.5 5.1-5.3' }),
      ])
    }

    function IconCheck(props) {
      return h(SvgIcon, { size: props.size || 12, strokeWidth: props.strokeWidth || 2.2, className: props.className }, [
        h('path', { key: 'a', d: 'M3.5 8.4 6.4 11.3 12.5 4.8' }),
      ])
    }

    function IconFolder(props) {
      return h(SvgIcon, { size: props.size || 24, className: props.className }, [
        h('path', { key: 'a', d: 'M3.5 6.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v9.3a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V6.5Z' }),
      ])
    }

    function IconLock(props) {
      return h(SvgIcon, { size: props.size || 14, className: props.className }, [
        h('rect', { key: 'a', x: 5, y: 10.5, width: 14, height: 10, rx: 2 }),
        h('path', { key: 'b', d: 'M8 10.5V8a4 4 0 0 1 8 0v2.5' }),
        h('path', { key: 'c', d: 'M12 14.5v2.5' }),
      ])
    }

    /** The sidebar's Skills entry icon; the sidebar owns the row, label, and selected state. */
    function SkillsPanelIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 18
      const active = !!(props && props.active)
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: active ? 2 : 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      },
        h('path', { d: 'M8.4 7.4V6.1a2 2 0 0 1 2-2h3.2a2 2 0 0 1 2 2v1.3' }),
        h('rect', { x: 3, y: 7.4, width: 18, height: 12.2, rx: 2.8 }),
        h('path', { d: 'M3 13.5h6.2' }),
        h('path', { d: 'M14.8 13.5h6.2' }),
        h('rect', { x: 9.2, y: 11.3, width: 5.6, height: 4.4, rx: 1.3 }),
      )
    }

    const CSS = `
.sa-page {
  --sa-page-inset: clamp(24px, 4vw, 48px);
  container: sa-page / size;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  height: 100%;
  min-height: 0;
  padding: 0 var(--sa-page-inset);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 22px;
}
.sa-content {
  flex: 1 1 auto;
  min-height: 0;
  width: calc(100% + 2 * var(--sa-page-inset));
  max-width: none;
  margin-inline: calc(-1 * var(--sa-page-inset));
  box-sizing: border-box;
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  overflow-x: hidden;
  overflow-y: auto;
  position: relative;
}
.sa-state-page {
  box-sizing: border-box;
  width: 100%;
  min-height: 100%;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 20px;
}
.sa-bar {
  flex: none;
  position: sticky;
  top: 0;
  z-index: 5;
  box-sizing: border-box;
  width: calc(100% + var(--dsh-scrollbar-width, 5px));
  background: var(--dsw-alias-bg-base);
  border-bottom: 0.5px solid var(--dsw-alias-border-l3);
  padding-inline: 20px 16px;
}
.sa-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding-block: 8px;
  box-sizing: border-box;
  width: 100%;
}
.sa-title {
  margin: 0;
}
.sa-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.sa-toolbar {
  grid-column: 2;
  grid-row: 1;
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px 12px;
  min-width: 0;
}
.sa-banner {
  box-sizing: border-box;
  width: 100%;
  max-width: 1000px;
  margin-inline: auto;
  padding: 20px 20px 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.sa-busy {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
}
.sa-btn {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}
.sa-btn:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.sa-btn-outline {
  border: 0.5px solid var(--dsw-alias-border-l3);
  background: transparent;
}
.sa-btn-primary {
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary));
  color: var(--dsw-alias-label-primary-foreground);
}
.sa-btn-danger {
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
  background: transparent;
  color: var(--dsw-alias-state-error-primary);
}
.sa-btn-danger-solid {
  background: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-label-primary-foreground);
}
.sa-btn-sm {
  height: 28px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-sm);
  font-size: 12px;
  line-height: 18px;
}
@media (hover: hover) {
  .sa-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
  .sa-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, color-mix(in srgb, var(--dsw-alias-brand-primary) 88%, var(--dsw-alias-label-primary-foreground))); }
  .sa-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
  .sa-btn-danger-solid:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 88%, var(--dsw-alias-label-primary-foreground)); }
}
.sa-btn-outline:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
.sa-btn:focus-visible,
.sa-tab:focus-visible,
.sa-skill-card:focus-visible,
.sa-switch:focus-visible,
.sa-seg-btn:focus-visible,
.sa-checkbox input:focus-visible,
.sa-input:focus-visible,
.sa-select:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.sa-tabs {
  grid-column: 1;
  grid-row: 1;
  display: flex;
  align-items: center;
  gap: 22px;
  height: 36px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.sa-tab {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 6px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 15px;
  line-height: 22px;
  font-weight: 400;
  white-space: nowrap;
  cursor: pointer;
}
.sa-tab[aria-selected='true'] {
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
}
.sa-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 0 -8px;
  height: 2px;
  background: var(--dsw-alias-label-primary);
}
@media (hover: hover) {
  .sa-tab:hover { color: var(--dsw-alias-label-primary); }
}
.sa-notice {
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.sa-notice-icon { color: var(--dsw-alias-label-secondary); margin-top: 2px; }
.sa-notice-error { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent); background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, var(--dsw-alias-state-error-primary)); }
.sa-notice-error .sa-notice-icon { color: var(--dsw-alias-state-error-primary); }
.sa-notice-success { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, transparent); background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, var(--dsw-alias-state-success-primary)); }
.sa-notice-success .sa-notice-icon { color: var(--dsw-alias-state-success-primary); }
.sa-notice-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.sa-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 40px 16px;
  text-align: center;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
.sa-state-icon-error { color: var(--dsw-alias-state-error-primary); }
.sa-state-title {
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
}
.sa-state-notice { position: static; max-width: 560px; text-align: left; }
.sa-spinner {
  box-sizing: border-box;
  width: 18px;
  height: 18px;
  border: 2px solid var(--dsw-alias-border-l3);
  border-top-color: var(--dsw-alias-brand-primary);
  border-radius: 50%;
  animation: sa-spin 0.9s linear infinite;
}
@keyframes sa-spin { to { transform: rotate(360deg); } }
.sa-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 32px 16px;
  text-align: center;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  border: 0.5px dashed var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xl);
  background: var(--dsw-alias-bg-layer-1);
}
.sa-empty-inline { padding: 20px 16px; }
.sa-empty-text { margin: 0; max-width: 520px; }
.sa-tabpanel {
  width: 100%;
  max-width: 1000px;
  margin-inline: auto;
  box-sizing: border-box;
  padding: 20px 20px 48px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.sa-workspace {
  flex: none;
  width: calc(100% + var(--dsh-scrollbar-width, 5px));
  max-width: none;
  margin-inline: 0;
  padding: 0;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 228px minmax(0, 1fr);
  align-items: start;
  gap: 0;
}
.sa-skill-list {
  position: sticky;
  top: 53px;
  height: calc(100cqh - 53px);
  overflow-y: auto;
  align-self: start;
  box-sizing: border-box;
  min-width: 0;
  padding: 24px 10px;
  border-inline-end: 0.5px solid var(--dsw-alias-border-l3);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sa-detail-pane {
  min-width: 0;
  box-sizing: border-box;
  padding: 44px 40px 40px;
}
.sa-skill-card {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 0;
  padding: 8px;
  border: 0;
  border-radius: var(--dsw-radius-xl);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.sa-skill-card[aria-pressed='true'] {
  background: var(--dsw-alias-interactive-bg-active);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3);
}
.sa-skill-card:active { background: var(--dsw-alias-interactive-bg-active); }
@media (hover: hover) {
  .sa-skill-card:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.sa-skill-card-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-secondary);
}
.sa-skill-card-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sa-skill-card-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sa-skill-card-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}
.sa-skill-card-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.sa-skill-card-meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sa-skill-card-meta-row .sa-skill-card-meta {
  flex: 1;
  min-width: 0;
}
.sa-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 400;
  line-height: 16px;
  white-space: nowrap;
}
.sa-badge-update {
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent);
  color: var(--dsw-alias-state-business-primary);
}
.sa-dot {
  display: inline-block;
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-label-secondary);
}
.sa-dot-muted { background: var(--dsw-alias-label-secondary); opacity: 0.55; }
.sa-dot-ok { background: var(--dsw-alias-state-success-primary); }
.sa-dot-warn { background: var(--dsw-alias-state-warn-primary); }
.sa-dot-error { background: var(--dsw-alias-state-error-primary); }
.sa-dot-brand { background: var(--dsw-alias-brand-primary); }
.sa-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 8px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.sa-detail {
  width: 100%;
  max-width: 960px;
  margin-inline: auto;
  min-width: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.sa-detail-head {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  min-width: 0;
}
.sa-detail-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-lg);
  color: var(--dsw-alias-label-secondary);
}
.sa-detail-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sa-detail-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.sa-detail-name {
  margin: 0;
  min-width: 0;
  font-size: 20px;
  font-weight: 500;
  line-height: 28px;
  overflow-wrap: anywhere;
}
.sa-detail-meta {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.sa-description {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.sa-facts {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-base);
}
.sa-fact {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}
.sa-fact-label {
  margin: 0;
  font-size: 12px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary);
}
.sa-fact-value {
  margin: 0;
  min-width: 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.sa-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 18px;
  padding: 1px 4px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.sa-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.sa-section-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.sa-section-title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
}
.sa-section-hint {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.sa-upstream-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.sa-upstream-label {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.sa-upstream-source {
  min-width: 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.sa-upstream-source-unset { color: var(--dsw-alias-label-secondary); }
.sa-upstream-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.sa-update-details {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.sa-update-status {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.sa-update-status > .sa-dot { margin-top: 6px; }
.sa-update-status > span:not(.sa-dot) { flex: 1; min-width: 0; }
.sa-update-status-available { color: var(--dsw-alias-label-primary); }
.sa-update-status-error { color: var(--dsw-alias-state-error-primary); }
.sa-ws-tree {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.sa-ws-node {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.sa-ws {
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-base);
  min-width: 0;
}
.sa-ws-children {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-left: 4px;
  padding-left: 16px;
  border-left: 1px solid var(--dsw-alias-border-l2);
  min-width: 0;
}
.sa-ws-children .sa-ws::before {
  content: '';
  position: absolute;
  left: -16px;
  top: 24px;
  width: 12px;
  height: 1px;
  background: var(--dsw-alias-border-l2);
}
.sa-ws-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}
.sa-ws-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sa-ws-title {
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.sa-ws-path {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.sa-ws-note {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.sa-switch {
  box-sizing: border-box;
  position: relative;
  flex: 0 0 auto;
  width: 36px;
  height: 20px;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l3);
  cursor: pointer;
  transition: background 120ms ease;
}
.sa-switch[aria-checked='true'] { background: var(--dsw-alias-brand-primary); }
.sa-switch:disabled { cursor: default; opacity: 0.5; }
.sa-switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-label-primary-foreground);
  transition: transform 120ms ease;
}
.sa-switch[aria-checked='false'] .sa-switch-thumb { background: var(--dsw-alias-switch-thumb); }
.sa-switch[aria-checked='true'] .sa-switch-thumb { background: var(--dsw-alias-label-primary-foreground); }
.sa-switch[aria-checked='true'] .sa-switch-thumb { transform: translateX(16px); }
.sa-hook-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 6px;
  border-top: 0.5px dashed var(--dsw-alias-border-l2);
}
.sa-hook-label {
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.sa-hook-hint {
  flex: 1 1 100%;
  min-width: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.sa-hook-row-muted .sa-hook-hint { flex: 0 1 auto; }
.sa-segmented {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
}
.sa-seg-btn {
  box-sizing: border-box;
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
  cursor: pointer;
}
.sa-seg-btn[aria-checked='true'] {
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 0 0 0.5px var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
}
.sa-seg-btn:disabled { cursor: not-allowed; opacity: 0.5; }
.sa-seg-btn[aria-checked='true']:disabled { opacity: 0.7; }
@media (hover: hover) {
  .sa-seg-btn:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
}
.sa-warning {
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent);
  border-radius: var(--dsw-radius-lg);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 90%, var(--dsw-alias-state-warn-primary));
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.sa-warning-icon { color: var(--dsw-alias-state-warn-primary); margin-top: 1px; }
.sa-warnings { display: flex; flex-direction: column; gap: 6px; }
.sa-danger-zone { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
.sa-confirm {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
  border-radius: var(--dsw-radius-lg);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 94%, var(--dsw-alias-state-error-primary));
}
.sa-confirm-text {
  margin: 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.sa-update-confirm {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 94%, var(--dsw-alias-state-warn-primary));
}
.sa-confirm-title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
}
.sa-confirm-warnings {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sa-confirm-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.sa-inline-error {
  box-sizing: border-box;
  padding: 8px 10px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent);
  border-radius: var(--dsw-radius-lg);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, var(--dsw-alias-state-error-primary));
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.sa-inline-hint {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-state-warn-primary);
}
.sa-intro {
  margin: 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary);
}
.sa-source-form,
.sa-install,
.sa-upstream-form {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xl);
  background: var(--dsw-alias-bg-layer-1);
}
.sa-form-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  min-width: 0;
}
.sa-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 200px;
  min-width: 0;
  font-size: 13px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.sa-field-grow { flex: 2 1 320px; }
.sa-field-label {
  font-size: 13px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.sa-input,
.sa-select {
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  outline: none;
}
.sa-select option {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.sa-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 0.85; }
.sa-input:focus,
.sa-select:focus {
  border-color: var(--dsw-alias-state-business-primary);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-state-business-primary);
}
.sa-input:disabled,
.sa-select:disabled { opacity: 0.5; cursor: not-allowed; }
.sa-form-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.sa-checkbox {
  display: inline-flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.sa-checkbox-control { position: relative; display: inline-flex; flex: none; margin-top: 2px; }
.sa-checkbox input {
  appearance: none;
  box-sizing: border-box;
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  margin: 0;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-base);
  cursor: inherit;
}
.sa-checkbox input:checked {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
}
.sa-checkbox-mark {
  position: absolute;
  inset: 0;
  margin: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  visibility: hidden;
  pointer-events: none;
  color: var(--dsw-alias-label-primary-foreground);
}
.sa-checkbox input:checked + .sa-checkbox-mark { visibility: visible; }
.sa-checkbox:has(input:disabled) { cursor: default; opacity: 0.5; }
.sa-source-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.sa-source-card {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xl);
  background: var(--dsw-alias-bg-layer-1);
  min-width: 0;
}
.sa-source-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.sa-source-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sa-source-id {
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.sa-source-actions { display: flex; flex: none; align-items: center; gap: 8px; }
.sa-source-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.sa-source-requested {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.sa-source-protected {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.sa-source-protected > svg { margin-top: 2px; }
.sa-source-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.sa-diag {
  padding: 8px 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-base);
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
}
.sa-diag-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.sa-diag-list { margin: 4px 0 0; padding-left: 18px; overflow-wrap: anywhere; }
.sa-diag-list li + li { margin-top: 2px; }
@media (max-width: 767px) {
  .sa-page { --sa-page-inset: 20px; }
  .sa-workspace { grid-template-columns: minmax(0, 1fr); }
  .sa-skill-list { position: static; height: auto; overflow-y: visible; border-inline-end: 0; padding: 20px 20px 0; }
  .sa-detail-pane { padding: 20px 20px 40px; }
  .sa-fact { grid-template-columns: minmax(0, 1fr); gap: 2px; }
  .sa-source-head { align-items: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  .sa-spinner { animation: none; }
  .sa-switch,
  .sa-switch-thumb { transition: none; }
}
`

    function SkillsPage(props) {
      const t = props && typeof props.t === 'function' ? props.t : fallbackTranslate
      const useWorkspaces = props && typeof props.useWorkspaces === 'function' ? props.useWorkspaces : useFallbackWorkspaces

      const [state, setState] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [refreshing, setRefreshing] = React.useState(false)
      const [refreshProgress, setRefreshProgress] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [pending, setPending] = React.useState(null)
      const [selectedSkill, setSelectedSkill] = React.useState(null)
      const [tab, setTab] = React.useState('installed')
      const [installOpen, setInstallOpen] = React.useState(false)
      const [installPath, setInstallPath] = React.useState('')
      const [installSourceId, setInstallSourceId] = React.useState('')
      const [installReplace, setInstallReplace] = React.useState(false)
      const [sourcePath, setSourcePath] = React.useState('')
      const [removeConfirm, setRemoveConfirm] = React.useState(null)
      const [deleteConfirm, setDeleteConfirm] = React.useState(false)
      const [updateConfirm, setUpdateConfirm] = React.useState(false)
      const [upstreamFormOpen, setUpstreamFormOpen] = React.useState(false)
      const [upstreamKind, setUpstreamKind] = React.useState('github')
      const [upstreamOwner, setUpstreamOwner] = React.useState('')
      const [upstreamRepo, setUpstreamRepo] = React.useState('')
      const [upstreamSubdir, setUpstreamSubdir] = React.useState('')
      const [upstreamRef, setUpstreamRef] = React.useState('')
      const [upstreamSource, setUpstreamSource] = React.useState('')
      const [upstreamSkillId, setUpstreamSkillId] = React.useState('')
      const [upstreamSlug, setUpstreamSlug] = React.useState('')
      const [upstreamClawhubOwner, setUpstreamClawhubOwner] = React.useState('')

      const aliveRef = React.useRef(true)
      const refreshInFlightRef = React.useRef(false)
      const installPathRef = React.useRef(null)
      const updateTriggerRef = React.useRef(null)
      const rawWorkspaces = useWorkspaces(selectWorkspaceItems)
      const workItems = Array.isArray(rawWorkspaces) ? rawWorkspaces : EMPTY
      const busy = loading || refreshing || pending !== null
      const styleEl = h('style', null, CSS)

      React.useEffect(function () {
        let disposed = false
        aliveRef.current = true
        requestJson('/skill-admin/api/state').then(function (res) {
          if (disposed || !aliveRef.current) return
          if (res.ok) {
            setState(res.state)
            setError(null)
          } else {
            setError({ scope: 'top', code: res.code, message: describeFailure(res, t) })
          }
          setLoading(false)
        })
        return function () {
          disposed = true
          aliveRef.current = false
        }
      }, [])

      React.useEffect(function () {
        if (!state) return
        const names = asArray(state.skills)
          .map(function (skill) { return skill && typeof skill.name === 'string' ? skill.name : '' })
          .filter(Boolean)
        if (selectedSkill && names.indexOf(selectedSkill) !== -1) {
          if (updateConfirm) {
            const current = asArray(state.skills).find(function (skill) { return skill && skill.name === selectedSkill })
            const update = current && current.update && typeof current.update === 'object' ? current.update : null
            if (!update || update.status !== 'update-available') {
              setUpdateConfirm(false)
              setError(function (prev) { return prev && prev.scope === 'update' ? null : prev })
            }
          }
          return
        }
        setSelectedSkill(names.length > 0 ? names[0] : null)
        setDeleteConfirm(false)
        setUpdateConfirm(false)
        setUpstreamFormOpen(false)
        setError(function (prev) {
          return prev && (prev.scope === 'delete' || prev.scope === 'update' || prev.scope === 'upstream' || prev.scope === 'upstream-form') ? null : prev
        })
      }, [state, selectedSkill, updateConfirm])

      React.useEffect(function () {
        if (!installOpen) return
        const list = state ? asArray(state.sources) : EMPTY
        if (list.length === 0) {
          if (installSourceId !== '') setInstallSourceId('')
          return
        }
        const current = list.find(function (source) { return source && source.id === installSourceId })
        if (current) return
        const preferred = list.find(function (source) { return source && source.exists !== false }) || list[0]
        setInstallSourceId(preferred && typeof preferred.id === 'string' ? preferred.id : '')
      }, [installOpen, state, installSourceId])

      React.useEffect(function () {
        if (installOpen && installPathRef.current && typeof installPathRef.current.focus === 'function') {
          installPathRef.current.focus()
        }
      }, [installOpen])

      React.useEffect(function () {
        if (!updateConfirm) return undefined
        function onKeyDown(event) {
          if (event && event.key === 'Escape' && !busy) {
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            cancelUpdateConfirm()
          }
        }
        if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
          document.addEventListener('keydown', onKeyDown)
          return function () {
            if (typeof document.removeEventListener === 'function') document.removeEventListener('keydown', onKeyDown)
          }
        }
        return undefined
      }, [updateConfirm, busy])

      function handleRetry() {
        if (busy) return
        if (!state) {
          setError(null)
          setLoading(true)
          requestJson('/skill-admin/api/state').then(function (res) {
            if (!aliveRef.current) return
            setLoading(false)
            if (res.ok) setState(res.state)
            else setError({ scope: 'top', code: res.code, message: describeFailure(res, t) })
          })
          return
        }
        handleRefresh()
      }

      if (loading && !state) {
        return h('div', { className: 'sa-page' },
          styleEl,
          h('div', { className: 'sa-content' },
            h('div', { className: 'sa-state-page' },
              h('div', { className: 'sa-state', role: 'status', 'aria-busy': 'true' },
                h('span', { className: 'sa-spinner', 'aria-hidden': 'true' }),
                h('div', { className: 'sa-state-title' }, t('loading'))
              )
            )
          )
        )
      }

      if (!state) {
        return h('div', { className: 'sa-page' },
          styleEl,
          h('div', { className: 'sa-content' },
            h('div', { className: 'sa-state-page' },
              h('div', { className: 'sa-state' },
                h(IconAlert, { size: 24, className: 'sa-state-icon-error' }),
                h('div', { className: 'sa-state-title' }, t('loadFailedTitle')),
                h('div', { className: 'sa-notice sa-notice-error sa-state-notice', role: 'alert' },
                  h('span', { className: 'sa-notice-text' }, error && error.message ? error.message : t('errorUnknown'))
                ),
                h('button', {
                  type: 'button',
                  className: 'sa-btn sa-btn-primary',
                  onClick: handleRetry,
                  disabled: busy,
                }, busy ? t('working') : t('retry'))
              )
            )
          )
        )
      }

      const plugin = state.plugin && typeof state.plugin === 'object' ? state.plugin : {}
      const config = state.config && typeof state.config === 'object' ? state.config : {}
      const skills = asArray(state.skills).filter(function (skill) { return skill && typeof skill.name === 'string' })
      const sources = asArray(state.sources).filter(function (source) { return source && typeof source === 'object' })
      const rules = asArray(state.workspaces).filter(function (rule) { return rule && typeof rule === 'object' })
      const adapters = asArray(state.adapters).filter(function (adapter) { return adapter && typeof adapter === 'object' })
      let platform = plugin.platform
      if (!platform && typeof navigator !== 'undefined' && navigator && /Win/i.test(String(navigator.platform))) platform = 'win32'

      let activeSkill = null
      if (selectedSkill) {
        activeSkill = skills.find(function (skill) { return skill.name === selectedSkill }) || null
      }
      if (!activeSkill && skills.length > 0) activeSkill = skills[0]
      const skillAdapters = activeSkill ? adaptersForSkill(adapters, activeSkill.name) : EMPTY

      function badgeFor(skill, ownAdapters) {
        if (!ownAdapters || ownAdapters.length === 0) return { text: t('noHook'), dot: 'sa-dot-muted' }
        let enabledCount = 0
        let autoCount = 0
        for (let i = 0; i < workItems.length; i++) {
          const ws = workItems[i]
          if (!ws || typeof ws.path !== 'string') continue
          const rule = effectiveRule(rules, ws.path, platform)
          if (!visibleForRule(rule, config, skill.name)) continue
          enabledCount++
          if (autoForRule(rule, config, skill.name, ownAdapters)) autoCount++
        }
        if (autoCount > 0) {
          return { text: tf(t, 'badgeAuto', { count: autoCount }), dot: 'sa-dot-ok', title: tf(t, 'badgeAutoTitle', { count: autoCount }) }
        }
        if (enabledCount > 0 || globalVisibleFor(config, skill.name)) {
          return { text: t('badgeManual'), dot: 'sa-dot-muted', title: t('badgeManualTitle') }
        }
        return { text: t('badgeDisabled'), dot: 'sa-dot-muted', title: t('badgeDisabledTitle') }
      }

      async function handleRefresh() {
        if (busy || refreshInFlightRef.current) return
        refreshInFlightRef.current = true
        try {
          setError(null)
          setNotice(null)
          setRefreshing(true)
          setRefreshProgress(null)
          const res = await requestJson('/skill-admin/api/state')
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'top', code: res.code, message: describeFailure(res, t) })
            return
          }
          setState(res.state)
          const names = asArray(res.state.skills)
            .filter(function (skill) {
              return skill && typeof skill.name === 'string' && skill.upstream && typeof skill.upstream === 'object'
            })
            .map(function (skill) { return skill.name })
          if (names.length > 0) await runRefreshChecks(names)
        } catch (error) {
          if (aliveRef.current) {
            setError({ scope: 'top', code: 'unexpected', message: describeFailure(null, t) })
          }
        } finally {
          refreshInFlightRef.current = false
          if (aliveRef.current) {
            setRefreshing(false)
            setRefreshProgress(null)
          }
        }
      }

      async function runRefreshChecks(names) {
        let firstError = null
        try {
          for (let i = 0; i < names.length; i++) {
            if (!aliveRef.current) return
            setRefreshProgress({ current: i + 1, total: names.length })
            const res = await requestJson('/skill-admin/api/action', {
              method: 'POST',
              headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'check-updates', name: names[i] }),
            })
            if (!aliveRef.current) return
            if (res.ok) {
              setState(res.state)
            } else if (!firstError) {
              firstError = { scope: 'top', code: res.code, message: describeFailure(res, t) }
              setError(firstError)
            }
          }
        } catch (error) {
          if (aliveRef.current) {
            setError({ scope: 'top', code: 'unexpected', message: describeFailure(null, t) })
          }
        } finally {
          if (aliveRef.current) {
            setRefreshing(false)
            setRefreshProgress(null)
          }
        }
      }

      function postAction(payload, key) {
        setError(null)
        setNotice(null)
        setPending({ key: key })
        return requestJson('/skill-admin/api/action', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(function (res) {
          if (aliveRef.current) setPending(null)
          return res
        })
      }

      function handleToggleSkill(ws, nextEnabled) {
        if (busy || !activeSkill || !ws || typeof ws.path !== 'string') return
        postAction({
          type: 'set-skill',
          skill: activeSkill.name,
          workspacePath: ws.path,
          enabled: nextEnabled === true,
        }, 'set-skill').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'top', code: res.code, message: describeFailure(res, t) })
            return
          }
          setState(res.state)
        })
      }

      function handleSetHook(ws, automatic) {
        if (busy || !activeSkill || !ws || typeof ws.path !== 'string') return
        const rule = effectiveRule(rules, ws.path, platform)
        const visible = visibleForRule(rule, config, activeSkill.name)
        const autoOn = visible && autoForRule(rule, config, activeSkill.name, skillAdapters)
        const want = automatic === true
        if (want === autoOn) return
        if (want && (!visible || skillAdapters.length === 0)) return
        postAction({
          type: 'set-hook',
          skill: activeSkill.name,
          workspacePath: ws.path,
          automatic: want,
        }, 'set-hook').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'top', code: res.code, message: describeFailure(res, t) })
            return
          }
          setState(res.state)
        })
      }

      function handleSelectSkill(name) {
        setSelectedSkill(name)
        setDeleteConfirm(false)
        setUpdateConfirm(false)
        setUpstreamFormOpen(false)
        setError(function (prev) {
          return prev && (prev.scope === 'delete' || prev.scope === 'update' || prev.scope === 'upstream' || prev.scope === 'upstream-form') ? null : prev
        })
      }

      function cancelDelete() {
        if (busy) return
        setDeleteConfirm(false)
        setError(function (prev) { return prev && prev.scope === 'delete' ? null : prev })
      }

      function handleDeleteSkill() {
        if (busy || !activeSkill) return
        const name = activeSkill.name
        postAction({ type: 'delete-skill', name: name }, 'delete-skill').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'delete', code: res.code, message: describeFailure(res, t) })
            return
          }
          const result = res.result && typeof res.result === 'object' ? res.result : {}
          const trashedTo = typeof result.trashedTo === 'string' && result.trashedTo ? result.trashedTo : ''
          setDeleteConfirm(false)
          setUpdateConfirm(false)
          setUpstreamFormOpen(false)
          setState(res.state)
          setNotice({
            tone: 'success',
            text: trashedTo
              ? tf(t, 'deletedNoticePath', { name: name, path: trashedTo })
              : tf(t, 'deletedNotice', { name: name }),
          })
        })
      }

      function openInstall() {
        if (busy) return
        const list = state ? asArray(state.sources) : EMPTY
        const preferred = list.find(function (source) { return source && source.exists !== false }) || list[0]
        const preferredId = preferred && typeof preferred.id === 'string' ? preferred.id : ''
        setInstallSourceId(function (current) {
          const stillThere = current && list.some(function (source) { return source && source.id === current })
          return stillThere ? current : preferredId
        })
        setError(function (prev) { return prev && prev.scope === 'install' ? null : prev })
        setNotice(null)
        setInstallOpen(true)
      }

      function closeInstall() {
        if (busy) return
        setInstallOpen(false)
        setInstallPath('')
        setInstallSourceId('')
        setInstallReplace(false)
        setError(function (prev) { return prev && prev.scope === 'install' ? null : prev })
      }

      function handleInstallKeyDown(event) {
        if (event && event.key === 'Escape' && !busy) {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          closeInstall()
        }
      }

      function handleInstallSubmit(event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (busy) return
        const value = installPath.trim()
        if (!value) {
          setError({ scope: 'install', code: null, message: t('installPathRequired') })
          return
        }
        if (!installSourceId) {
          setError({ scope: 'install', code: null, message: t('installSourceRequired') })
          return
        }
        postAction({
          type: 'install-skill',
          path: value,
          sourceId: installSourceId,
          replace: installReplace === true,
        }, 'install-skill').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'install', code: res.code, message: describeFailure(res, t) })
            return
          }
          const result = res.result && typeof res.result === 'object' ? res.result : {}
          const name = typeof result.name === 'string' && result.name ? result.name : value
          const replaced = result.replaced === true
          const trashedTo = typeof result.trashedTo === 'string' && result.trashedTo ? result.trashedTo : ''
          const noticeKey = replaced
            ? (trashedTo ? 'installedReplacedNoticePath' : 'installedReplacedNotice')
            : 'installedNotice'
          setInstallOpen(false)
          setInstallPath('')
          setInstallSourceId('')
          setInstallReplace(false)
          setUpdateConfirm(false)
          setUpstreamFormOpen(false)
          setState(res.state)
          if (typeof result.name === 'string' && result.name) setSelectedSkill(result.name)
          setTab('installed')
          setNotice({ tone: 'success', text: tf(t, noticeKey, { name: name, path: trashedTo }) })
        })
      }

      function handleAddSource(event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (busy) return
        const value = sourcePath.trim()
        if (!value) {
          setError({ scope: 'top', code: null, message: t('sourcePathRequired') })
          return
        }
        postAction({ type: 'add-source', path: value }, 'add-source').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'top', code: res.code, message: describeFailure(res, t) })
            return
          }
          setSourcePath('')
          setState(res.state)
          setNotice({ tone: 'success', text: t('sourceAdded') })
        })
      }

      function handleRemoveSource(id) {
        if (busy) return
        postAction({ type: 'remove-source', id: id }, 'remove-source').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'top', code: res.code, message: describeFailure(res, t) })
            return
          }
          setRemoveConfirm(null)
          setState(res.state)
          setNotice({ tone: 'success', text: tf(t, 'sourceRemoved', { id: id }) })
        })
      }

      function resetUpstreamForm() {
        setUpstreamKind('github')
        setUpstreamOwner('')
        setUpstreamRepo('')
        setUpstreamSubdir('')
        setUpstreamRef('')
        setUpstreamSource('')
        setUpstreamSkillId('')
        setUpstreamSlug('')
        setUpstreamClawhubOwner('')
      }

      function openUpstreamForm() {
        if (busy) return
        const up = activeSkill && activeSkill.upstream && typeof activeSkill.upstream === 'object' ? activeSkill.upstream : null
        const kind = up && (up.kind === 'github' || up.kind === 'skills-sh' || up.kind === 'clawhub') ? up.kind : 'github'
        setUpstreamKind(kind)
        setUpstreamOwner(up && up.kind === 'github' && up.owner != null ? String(up.owner) : '')
        setUpstreamRepo(up && up.kind === 'github' && up.repo != null ? String(up.repo) : '')
        setUpstreamSubdir(up && up.kind === 'github' && up.subdir != null ? String(up.subdir) : '')
        setUpstreamRef(up && up.kind === 'github' && up.ref != null ? String(up.ref) : '')
        setUpstreamSource(up && up.kind === 'skills-sh' && up.source != null ? String(up.source) : '')
        setUpstreamSkillId(up && up.kind === 'skills-sh' && up.skillId != null ? String(up.skillId) : '')
        setUpstreamSlug(up && up.kind === 'clawhub' && up.slug != null ? String(up.slug) : '')
        setUpstreamClawhubOwner(up && up.kind === 'clawhub' && up.owner != null ? String(up.owner) : '')
        setUpdateConfirm(false)
        setError(function (prev) {
          return prev && (prev.scope === 'upstream-form' || prev.scope === 'upstream' || prev.scope === 'update') ? null : prev
        })
        setNotice(null)
        setUpstreamFormOpen(true)
      }

      function closeUpstreamForm() {
        if (busy) return
        setUpstreamFormOpen(false)
        resetUpstreamForm()
        setError(function (prev) { return prev && prev.scope === 'upstream-form' ? null : prev })
      }

      function handleUpstreamFormKeyDown(event) {
        if (event && event.key === 'Escape' && !busy) {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          closeUpstreamForm()
        }
      }

      function handleUpstreamSubmit(event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (busy || !activeSkill) return
        const name = activeSkill.name
        let upstream = null
        if (upstreamKind === 'github') {
          const owner = upstreamOwner.trim()
          const repo = upstreamRepo.trim()
          if (!owner) {
            setError({ scope: 'upstream-form', code: null, message: t('upstreamOwnerRequired') })
            return
          }
          if (!repo) {
            setError({ scope: 'upstream-form', code: null, message: t('upstreamRepoRequired') })
            return
          }
          upstream = { kind: 'github', owner: owner, repo: repo }
          const subdir = upstreamSubdir.trim()
          const ref = upstreamRef.trim()
          if (subdir) upstream.subdir = subdir
          if (ref) upstream.ref = ref
        } else if (upstreamKind === 'skills-sh') {
          const source = upstreamSource.trim()
          const skillId = upstreamSkillId.trim()
          if (!source) {
            setError({ scope: 'upstream-form', code: null, message: t('upstreamSourceRequired') })
            return
          }
          const parts = source.split('/')
          if (parts.length !== 2 || !parts[0] || !parts[1]) {
            setError({ scope: 'upstream-form', code: null, message: t('upstreamSourceFormat') })
            return
          }
          if (!skillId) {
            setError({ scope: 'upstream-form', code: null, message: t('upstreamSkillIdRequired') })
            return
          }
          upstream = { kind: 'skills-sh', source: source, skillId: skillId }
        } else {
          const slug = upstreamSlug.trim()
          if (!slug) {
            setError({ scope: 'upstream-form', code: null, message: t('upstreamSlugRequired') })
            return
          }
          upstream = { kind: 'clawhub', slug: slug }
          const owner = upstreamClawhubOwner.trim()
          if (owner) upstream.owner = owner
        }
        postAction({ type: 'set-upstream', name: name, upstream: upstream }, 'set-upstream').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'upstream-form', code: res.code, message: describeFailure(res, t) })
            return
          }
          setUpstreamFormOpen(false)
          resetUpstreamForm()
          setUpdateConfirm(false)
          setState(res.state)
          setNotice({ tone: 'success', text: t('upstreamSavedNotice') })
        })
      }

      function handleRemoveUpstream() {
        if (busy || !activeSkill) return
        const name = activeSkill.name
        postAction({ type: 'remove-upstream', name: name }, 'remove-upstream').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'upstream', code: res.code, message: describeFailure(res, t) })
            return
          }
          setUpstreamFormOpen(false)
          resetUpstreamForm()
          setUpdateConfirm(false)
          setState(res.state)
          setNotice({ tone: 'success', text: t('upstreamRemovedNotice') })
        })
      }

      function handleCheckSkillUpdates(skill) {
        if (busy || !skill || !skill.name || !skill.upstream) return
        const name = skill.name
        postAction({ type: 'check-updates', name: name }, 'check-updates:' + name).then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'upstream', code: res.code, message: describeFailure(res, t) })
            return
          }
          setState(res.state)
        })
      }

      function openUpdateConfirm() {
        if (busy || !activeSkill) return
        setDeleteConfirm(false)
        setError(function (prev) { return prev && (prev.scope === 'update' || prev.scope === 'delete') ? null : prev })
        setUpdateConfirm(true)
      }

      function cancelUpdateConfirm() {
        if (busy) return
        setUpdateConfirm(false)
        setError(function (prev) { return prev && prev.scope === 'update' ? null : prev })
        if (updateTriggerRef.current && typeof updateTriggerRef.current.focus === 'function') {
          updateTriggerRef.current.focus()
        }
      }

      function handleUpdateConfirmKeyDown(event) {
        if (event && event.key === 'Escape' && !busy) {
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          cancelUpdateConfirm()
        }
      }

      function handleUpdateSkill() {
        if (busy || !activeSkill) return
        const name = activeSkill.name
        const fallbackVersion = activeSkill.update && activeSkill.update.latestVersion != null && String(activeSkill.update.latestVersion) !== ''
          ? String(activeSkill.update.latestVersion)
          : ''
        postAction({ type: 'update-skill', name: name }, 'update-skill').then(function (res) {
          if (!aliveRef.current) return
          if (!res.ok) {
            setError({ scope: 'update', code: res.code, message: describeFailure(res, t) })
            return
          }
          const result = res.result && typeof res.result === 'object' ? res.result : {}
          const resultVersion = result.toVersion != null && String(result.toVersion) !== '' ? String(result.toVersion) : ''
          const version = resultVersion || fallbackVersion || t('versionUnknown')
          const trashedTo = typeof result.trashedTo === 'string' && result.trashedTo ? result.trashedTo : ''
          setUpdateConfirm(false)
          setUpstreamFormOpen(false)
          resetUpstreamForm()
          setState(res.state)
          if (typeof result.name === 'string' && result.name) setSelectedSkill(result.name)
          setNotice({
            tone: 'success',
            text: trashedTo
              ? tf(t, 'updatedNoticePath', { version: version, path: trashedTo })
              : tf(t, 'updatedNotice', { version: version }),
          })
        })
      }

      function handleTabKeyDown(event) {
        if (!event || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        const next = tab === 'installed' ? 'sources' : 'installed'
        setTab(next)
        if (typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
          const node = document.getElementById('sa-tab-' + next)
          if (node && typeof node.focus === 'function') node.focus()
        }
      }

      function renderHeader() {
        const refreshLabel = refreshProgress
          ? tf(t, 'refreshCount', { current: refreshProgress.current, total: refreshProgress.total })
          : (refreshing ? t('refreshing') : t('refresh'))
        return h('div', { className: 'sa-bar' },
          h('header', { className: 'sa-head' },
            h('h1', { className: 'sa-title sa-sr-only' }, t('title')),
            h('div', { className: 'sa-toolbar' },
              busy ? h('span', { className: 'sa-busy', role: 'status' }, t('working')) : null,
              h('button', {
                type: 'button',
                className: 'sa-btn sa-btn-outline',
                onClick: handleRefresh,
                disabled: busy,
                'aria-label': t('refresh'),
                'aria-busy': refreshing ? 'true' : 'false',
              }, h(IconRefresh, { size: 13 }), h('span', null, refreshLabel)),
              refreshProgress
                ? h('span', { className: 'sa-sr-only', role: 'status' }, tf(t, 'refreshChecking', { current: refreshProgress.current, total: refreshProgress.total }))
                : null,
              h('button', {
                type: 'button',
                className: 'sa-btn sa-btn-primary',
                onClick: openInstall,
                disabled: busy,
              }, h(IconPlus, { size: 13 }), h('span', null, t('installSkill')))
            ),
            renderTabs()
          )
        )
      }

      function renderTabs() {
        function tabButton(id, label) {
          const selected = tab === id
          return h('button', {
            key: id,
            id: 'sa-tab-' + id,
            type: 'button',
            role: 'tab',
            'aria-selected': selected ? 'true' : 'false',
            'aria-controls': 'sa-panel-' + id,
            tabIndex: selected ? 0 : -1,
            className: 'sa-tab',
            onClick: function () { setTab(id) },
            onKeyDown: handleTabKeyDown,
          }, label)
        }
        return h('div', { className: 'sa-tabs', role: 'tablist', 'aria-label': t('tabsLabel') },
          tabButton('installed', t('installedTab')),
          tabButton('sources', t('sourcesTab'))
        )
      }

      function renderNotice() {
        if (error && error.scope === 'top') {
          return h('div', { className: 'sa-notice sa-notice-error', role: 'alert' },
            h(IconAlert, { size: 16, className: 'sa-notice-icon' }),
            h('span', { className: 'sa-notice-text' }, error.message)
          )
        }
        if (notice) {
          return h('div', { className: 'sa-notice sa-notice-success', role: 'status' },
            h(IconCheckCircle, { size: 16, className: 'sa-notice-icon' }),
            h('span', { className: 'sa-notice-text' }, notice.text)
          )
        }
        return null
      }

      function renderInstallForm() {
        if (!installOpen) return null
        const sourceOptions = sources.map(function (source) {
          const id = source.id != null ? String(source.id) : ''
          return h('option', { key: id, value: id }, sourceOptionLabel(t, source))
        })
        return h('form', {
          className: 'sa-install',
          onSubmit: handleInstallSubmit,
          onKeyDown: handleInstallKeyDown,
          'aria-labelledby': 'sa-install-title',
        },
          h('div', { className: 'sa-section-head' },
            h('h3', { id: 'sa-install-title', className: 'sa-section-title' }, t('installTitle')),
            h('p', { className: 'sa-section-hint' }, t('installHint'))
          ),
          h('div', { className: 'sa-form-row' },
            h('label', { className: 'sa-field sa-field-grow' },
              h('span', { className: 'sa-field-label' }, t('installLocalPath')),
              h('input', {
                ref: installPathRef,
                type: 'text',
                className: 'sa-input',
                value: installPath,
                onChange: function (event) { setInstallPath(event.target.value) },
                placeholder: t('installPathPlaceholder'),
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
              })
            ),
            h('label', { className: 'sa-field' },
              h('span', { className: 'sa-field-label' }, t('installTargetSource')),
              h('select', {
                className: 'sa-select',
                value: installSourceId,
                onChange: function (event) { setInstallSourceId(event.target.value) },
                disabled: busy || sources.length === 0,
              }, sourceOptions)
            )
          ),
          sources.length === 0 ? h('p', { className: 'sa-inline-hint' }, t('installNoSources')) : null,
          h('label', { className: 'sa-checkbox' },
            h('span', { className: 'sa-checkbox-control' },
              h('input', {
                type: 'checkbox',
                checked: installReplace === true,
                onChange: function (event) { setInstallReplace(event.target.checked === true) },
                disabled: busy,
              }),
              h('span', { className: 'sa-checkbox-mark', 'aria-hidden': 'true' }, h(IconCheck, { size: 12, strokeWidth: 2.6 }))
            ),
            h('span', null, t('installReplace'))
          ),
          error && error.scope === 'install' ? h('div', { className: 'sa-inline-error', role: 'alert' }, error.message) : null,
          h('div', { className: 'sa-form-actions' },
            h('button', {
              type: 'button',
              className: 'sa-btn sa-btn-outline',
              onClick: closeInstall,
              disabled: busy,
            }, t('cancel')),
            h('button', {
              type: 'submit',
              className: 'sa-btn sa-btn-primary',
              disabled: busy || sources.length === 0,
            }, pending && pending.key === 'install-skill' ? t('installing') : t('installSubmit'))
          )
        )
      }

      function renderBanner() {
        const noticeEl = renderNotice()
        const installEl = renderInstallForm()
        if (!noticeEl && !installEl) return null
        return h('div', { className: 'sa-banner' }, noticeEl, installEl)
      }

      function renderInstalled() {
        const cards = skills.map(function (skill) {
          const ownAdapters = adaptersForSkill(adapters, skill.name)
          const badge = badgeFor(skill, ownAdapters)
          const isSelected = !!(activeSkill && activeSkill.name === skill.name)
          const hasUpdate = !!(skill.update && typeof skill.update === 'object' && skill.update.status === 'update-available')
          return h('button', {
            key: skill.name,
            type: 'button',
            className: 'sa-skill-card',
            'aria-pressed': isSelected ? 'true' : 'false',
            onClick: function () { handleSelectSkill(skill.name) },
            title: skill.name,
          },
            h('span', { className: 'sa-skill-card-icon', 'aria-hidden': 'true' }, h(SkillGlyph, { size: 18 })),
            h('span', { className: 'sa-skill-card-main' },
              h('span', { className: 'sa-skill-card-title-row' },
                h('span', { className: 'sa-skill-card-name' }, skill.name),
                h('span', { className: 'sa-badge', title: badge.title },
                  h('span', { className: 'sa-dot ' + badge.dot, 'aria-hidden': 'true' }),
                  badge.text
                )
              ),
              h('span', { className: 'sa-skill-card-meta-row' },
                hasUpdate
                  ? h('span', { className: 'sa-badge sa-badge-update', title: t('badgeUpdateTitle') },
                      h('span', { className: 'sa-dot sa-dot-brand', 'aria-hidden': 'true' }),
                      t('badgeUpdate')
                    )
                  : null,
                h('span', { className: 'sa-skill-card-meta' }, skillMetaText(t, skill))
              )
            )
          )
        })
        if (skills.length === 0) {
          return h('div', {
            role: 'tabpanel',
            id: 'sa-panel-installed',
            'aria-labelledby': 'sa-tab-installed',
            className: 'sa-tabpanel',
          },
            h('div', { className: 'sa-empty' },
              h(SkillGlyph, { size: 24 }),
              h('div', { className: 'sa-state-title' }, t('emptySkillsTitle')),
              h('p', { className: 'sa-empty-text' }, t('emptySkillsText'))
            )
          )
        }
        return h('div', {
          role: 'tabpanel',
          id: 'sa-panel-installed',
          'aria-labelledby': 'sa-tab-installed',
          className: 'sa-tabpanel sa-workspace',
        },
          h('div', { className: 'sa-skill-list', role: 'group', 'aria-label': t('skillListLabel') }, cards),
          h('div', { className: 'sa-detail-pane' }, renderDetail())
        )
      }

      function renderUpstreamForm(skill) {
        if (!upstreamFormOpen) return null
        const isEditing = !!(skill.upstream && typeof skill.upstream === 'object')
        function field(key, label, control) {
          return h('label', { className: 'sa-field', key: key },
            h('span', { className: 'sa-field-label' }, label),
            control
          )
        }
        function textInput(value, onChange, placeholder) {
          return h('input', {
            type: 'text',
            className: 'sa-input',
            value: value,
            onChange: function (event) { onChange(event.target.value) },
            placeholder: placeholder,
            disabled: busy,
            autoComplete: 'off',
            spellCheck: false,
          })
        }
        const kindOptions = [
          h('option', { key: 'github', value: 'github' }, t('upstreamKindGithub')),
          h('option', { key: 'skills-sh', value: 'skills-sh' }, t('upstreamKindSkillsSh')),
          h('option', { key: 'clawhub', value: 'clawhub' }, t('upstreamKindClawhub')),
        ]
        const rows = []
        rows.push(h('div', { className: 'sa-form-row', key: 'kind-row' },
          field('kind', t('upstreamKindLabel'), h('select', {
            className: 'sa-select',
            value: upstreamKind,
            onChange: function (event) {
              setUpstreamKind(event.target.value)
              setError(function (prev) { return prev && prev.scope === 'upstream-form' ? null : prev })
            },
            disabled: busy,
          }, kindOptions))
        ))
        if (upstreamKind === 'github') {
          rows.push(h('div', { className: 'sa-form-row', key: 'github-row-1' },
            field('owner', t('upstreamOwnerLabel'), textInput(upstreamOwner, setUpstreamOwner, t('upstreamOwnerPlaceholder'))),
            field('repo', t('upstreamRepoLabel'), textInput(upstreamRepo, setUpstreamRepo, t('upstreamRepoPlaceholder')))
          ))
          rows.push(h('div', { className: 'sa-form-row', key: 'github-row-2' },
            field('subdir', t('upstreamSubdirLabel'), textInput(upstreamSubdir, setUpstreamSubdir, t('upstreamSubdirPlaceholder'))),
            field('ref', t('upstreamRefLabel'), textInput(upstreamRef, setUpstreamRef, t('upstreamRefPlaceholder')))
          ))
        } else if (upstreamKind === 'skills-sh') {
          rows.push(h('div', { className: 'sa-form-row', key: 'skills-sh-row' },
            field('source', t('upstreamSourceLabel'), textInput(upstreamSource, setUpstreamSource, t('upstreamSourcePlaceholder'))),
            field('skillId', t('upstreamSkillIdLabel'), textInput(upstreamSkillId, setUpstreamSkillId, t('upstreamSkillIdPlaceholder')))
          ))
        } else {
          rows.push(h('div', { className: 'sa-form-row', key: 'clawhub-row' },
            field('slug', t('upstreamSlugLabel'), textInput(upstreamSlug, setUpstreamSlug, t('upstreamSlugPlaceholder'))),
            field('clawhubOwner', t('upstreamClawhubOwnerLabel'), textInput(upstreamClawhubOwner, setUpstreamClawhubOwner, t('upstreamClawhubOwnerPlaceholder')))
          ))
        }
        return h('form', {
          className: 'sa-upstream-form',
          key: 'upstream-form',
          onSubmit: handleUpstreamSubmit,
          onKeyDown: handleUpstreamFormKeyDown,
          'aria-labelledby': 'sa-upstream-form-title',
        },
          h('div', { className: 'sa-section-head' },
            h('h3', { id: 'sa-upstream-form-title', className: 'sa-section-title' }, isEditing ? t('upstreamFormEditTitle') : t('upstreamFormAddTitle')),
            h('p', { className: 'sa-section-hint' }, t('upstreamFormHint'))
          ),
          rows,
          error && error.scope === 'upstream-form' ? h('div', { className: 'sa-inline-error', role: 'alert' }, error.message) : null,
          h('div', { className: 'sa-form-actions' },
            h('button', {
              type: 'button',
              className: 'sa-btn sa-btn-outline sa-btn-sm',
              onClick: closeUpstreamForm,
              disabled: busy,
            }, t('cancel')),
            h('button', {
              type: 'submit',
              className: 'sa-btn sa-btn-primary sa-btn-sm',
              disabled: busy,
            }, pending && pending.key === 'set-upstream' ? t('savingUpstream') : t('saveUpstream'))
          )
        )
      }

      function renderUpdateConfirm(skill, upstream, update) {
        if (!updateConfirm) return null
        if (!upstream || !update || update.status !== 'update-available') return null
        const impacts = Array.isArray(update.adapterImpact) ? update.adapterImpact.filter(function (impact) {
          return impact && typeof impact === 'object'
        }) : EMPTY
        return h('div', {
          className: 'sa-confirm sa-update-confirm',
          key: 'update-confirm',
          role: 'group',
          'aria-labelledby': 'sa-update-confirm-title',
          onKeyDown: handleUpdateConfirmKeyDown,
        },
          h('h3', { id: 'sa-update-confirm-title', className: 'sa-confirm-title' }, t('updateConfirmTitle')),
          h('p', { className: 'sa-confirm-text' }, tf(t, 'updateConfirmSource', { source: upstreamSummaryText(t, upstream) })),
          h('p', { className: 'sa-confirm-text' }, tf(t, 'updateConfirmVersions', {
            current: versionOrDash(update.currentVersion),
            latest: versionOrDash(update.latestVersion),
          })),
          update.localModified === true
            ? h('div', { className: 'sa-warning', role: 'note' },
                h(IconAlert, { size: 16, className: 'sa-warning-icon' }),
                h('span', null, t('updateConfirmLocalModified'))
              )
            : null,
          impacts.length > 0
            ? h('div', { className: 'sa-confirm-warnings' }, impacts.map(function (impact, index) {
                const expected = impact.expectedVersion != null && String(impact.expectedVersion) !== '' ? String(impact.expectedVersion) : t('versionUnknown')
                const latest = impact.latestVersion != null && String(impact.latestVersion) !== '' ? String(impact.latestVersion) : t('versionUnknown')
                return h('div', { className: 'sa-warning', role: 'note', key: 'impact-' + index },
                  h(IconAlert, { size: 16, className: 'sa-warning-icon' }),
                  h('span', null, tf(t, 'updateAdapterWarning', { expected: expected, latest: latest }))
                )
              }))
            : null,
          h('p', { className: 'sa-confirm-text' }, t('updateConfirmTrashNote')),
          error && error.scope === 'update' ? h('div', { className: 'sa-inline-error', role: 'alert' }, error.message) : null,
          h('div', { className: 'sa-confirm-actions' },
            h('button', {
              type: 'button',
              className: 'sa-btn sa-btn-outline sa-btn-sm',
              onClick: cancelUpdateConfirm,
              disabled: busy,
              autoFocus: true,
            }, t('cancel')),
            h('button', {
              type: 'button',
              className: 'sa-btn sa-btn-primary sa-btn-sm',
              onClick: handleUpdateSkill,
              disabled: busy,
            }, pending && pending.key === 'update-skill' ? t('updating') : t('updateConfirmSubmit'))
          )
        )
      }

      function renderUpstreamSection(skill) {
        const upstream = skill.upstream && typeof skill.upstream === 'object' ? skill.upstream : null
        const update = skill.update && typeof skill.update === 'object' ? skill.update : null
        const status = update && typeof update.status === 'string' ? update.status : ''
        const checkingSelf = !!(pending && pending.key === 'check-updates:' + skill.name)
        const available = !!(upstream && update && status === 'update-available')
        const latestVersion = update && update.latestVersion != null && String(update.latestVersion) !== ''
          ? String(update.latestVersion)
          : ''
        const updateLabel = latestVersion ? tf(t, 'updateToVersion', { version: latestVersion }) : t('updateToLatestCommit')
        const summary = h('div', { className: 'sa-upstream-summary' },
          h('span', { className: 'sa-upstream-label' }, t('upstreamLabel')),
          h('span', { className: 'sa-upstream-source' + (upstream ? '' : ' sa-upstream-source-unset') }, upstreamSummaryText(t, upstream)),
          upstream && upstream.version != null && String(upstream.version) !== ''
            ? h('span', { className: 'sa-tag' }, tf(t, 'upstreamBaseline', { version: String(upstream.version) }))
            : null
        )
        const actionChildren = [
          h('button', {
            key: 'check',
            type: 'button',
            className: 'sa-btn sa-btn-outline sa-btn-sm',
            onClick: function () { handleCheckSkillUpdates(skill) },
            disabled: busy || !upstream,
            title: upstream ? t('checkUpdates') : t('checkUpdatesUnavailableTitle'),
            'aria-busy': checkingSelf ? 'true' : 'false',
          }, h(IconRefresh, { size: 13 }), h('span', null, checkingSelf ? t('checkingUpdates') : t('checkUpdates'))),
        ]
        if (available) {
          actionChildren.push(h('button', {
            key: 'update',
            ref: updateTriggerRef,
            type: 'button',
            className: 'sa-btn sa-btn-primary sa-btn-sm',
            onClick: openUpdateConfirm,
            disabled: busy,
            'aria-expanded': updateConfirm ? 'true' : 'false',
          }, h('span', null, updateLabel)))
        }
        actionChildren.push(h('button', {
          key: 'edit',
          type: 'button',
          className: 'sa-btn sa-btn-outline sa-btn-sm',
          onClick: openUpstreamForm,
          disabled: busy,
          'aria-expanded': upstreamFormOpen ? 'true' : 'false',
        }, h('span', null, upstream ? t('editUpstream') : t('setUpstream'))))
        if (upstream) {
          actionChildren.push(h('button', {
            key: 'remove',
            type: 'button',
            className: 'sa-btn sa-btn-danger sa-btn-sm',
            onClick: handleRemoveUpstream,
            disabled: busy,
          }, h(IconTrash, { size: 14 }), h('span', null, pending && pending.key === 'remove-upstream' ? t('removingUpstream') : t('removeUpstream'))))
        }
        const actions = h('div', { className: 'sa-upstream-actions', key: 'actions' }, actionChildren)
        const details = []
        if (upstream) {
          if (!update) {
            details.push(h('div', { className: 'sa-update-status', key: 'status', role: 'note' }, t('updateNeverChecked')))
          } else if (status === 'up-to-date') {
            const upToDateVersion = update.latestVersion != null && String(update.latestVersion) !== ''
              ? update.latestVersion
              : update.currentVersion
            const version = versionOrDash(upToDateVersion)
            const time = checkedTimeText(update.checkedAt)
            const base = tf(t, 'updateUpToDate', { version: version })
            details.push(h('div', { className: 'sa-update-status sa-update-status-ok', key: 'status', role: 'status' },
              h('span', { className: 'sa-dot sa-dot-ok', 'aria-hidden': 'true' }),
              h('span', null, time ? base + ' · ' + tf(t, 'updateCheckedAt', { time: time }) : base)
            ))
          } else if (status === 'update-available') {
            const time = checkedTimeText(update.checkedAt)
            const cur = update.currentVersion
            const latest = update.latestVersion
            const both = cur != null && String(cur) !== '' && latest != null && String(latest) !== ''
            const base = both && String(cur) === String(latest)
              ? t('updateAvailableSameVersion')
              : tf(t, 'updateAvailableVersions', { current: versionOrDash(cur), latest: versionOrDash(latest) })
            details.push(h('div', { className: 'sa-update-status sa-update-status-available', key: 'status', role: 'status' },
              h('span', { className: 'sa-dot sa-dot-brand', 'aria-hidden': 'true' }),
              h('span', null, time ? base + ' · ' + tf(t, 'updateCheckedAt', { time: time }) : base)
            ))
          } else if (status === 'error') {
            const message = typeof update.message === 'string' && update.message.trim() ? update.message.trim() : t('errorUnknown')
            details.push(h('div', { className: 'sa-update-status sa-update-status-error', key: 'status', role: 'alert' },
              h('span', { className: 'sa-dot sa-dot-error', 'aria-hidden': 'true' }),
              h('span', null, tf(t, 'updateErrorStatus', { message: message }))
            ))
          }
          if (update && update.localModified === true) {
            details.push(h('div', { className: 'sa-warning', key: 'local-modified', role: 'note' },
              h(IconAlert, { size: 16, className: 'sa-warning-icon' }),
              h('span', null, t('updateLocalModified'))
            ))
          }
          if (update && Array.isArray(update.adapterImpact) && update.adapterImpact.length > 0) {
            update.adapterImpact.forEach(function (impact, index) {
              if (!impact || typeof impact !== 'object') return
              const expected = impact.expectedVersion != null && String(impact.expectedVersion) !== '' ? String(impact.expectedVersion) : t('versionUnknown')
              const latest = impact.latestVersion != null && String(impact.latestVersion) !== '' ? String(impact.latestVersion) : t('versionUnknown')
              details.push(h('div', { className: 'sa-warning', key: 'adapter-impact-' + index, role: 'note' },
                h(IconAlert, { size: 16, className: 'sa-warning-icon' }),
                h('span', null, tf(t, 'updateAdapterWarning', { expected: expected, latest: latest }))
              ))
            })
          }
          if (error && error.scope === 'upstream') {
            details.push(h('div', { className: 'sa-inline-error', key: 'upstream-error', role: 'alert' }, error.message))
          }
          if (error && error.scope === 'update' && !updateConfirm) {
            details.push(h('div', { className: 'sa-inline-error', key: 'update-error', role: 'alert' }, error.message))
          }
        }
        return h('div', { className: 'sa-section sa-upstream-section', key: 'upstream' },
          h('div', { className: 'sa-section-head' },
            h('h3', { className: 'sa-section-title' }, t('upstreamSectionTitle')),
            h('p', { className: 'sa-section-hint' }, t('upstreamSectionHint'))
          ),
          summary,
          actions,
          details.length > 0 ? h('div', { className: 'sa-update-details' }, details) : null,
          renderUpstreamForm(skill),
          renderUpdateConfirm(skill, upstream, update)
        )
      }

      function renderDetail() {
        if (!activeSkill) return null
        const skill = activeSkill
        const badge = badgeFor(skill, skillAdapters)
        const description = typeof skill.description === 'string' && skill.description.trim()
          ? skill.description
          : t('noDescription')
        const warnings = skillAdapters.filter(function (adapter) {
          return !adapter.actualVersion || adapter.actualVersion !== adapter.expectedVersion
        })
        const facts = h('dl', { className: 'sa-facts' },
          h('div', { className: 'sa-fact' },
            h('dt', { className: 'sa-fact-label' }, t('factPath')),
            h('dd', { className: 'sa-fact-value' }, h('code', { className: 'sa-code' }, skill.path != null ? String(skill.path) : ''))
          ),
          h('div', { className: 'sa-fact' },
            h('dt', { className: 'sa-fact-label' }, t('factSource')),
            h('dd', { className: 'sa-fact-value' }, skill.sourceLabel || skill.sourceId ? String(skill.sourceLabel || skill.sourceId) : '—')
          ),
          h('div', { className: 'sa-fact' },
            h('dt', { className: 'sa-fact-label' }, t('factPolicy')),
            h('dd', { className: 'sa-fact-value' },
              h('span', { className: 'sa-tag' },
                h('span', { className: 'sa-dot sa-dot-brand', 'aria-hidden': 'true' }),
                policyLabel(t, skill.policy)
              )
            )
          )
        )
        const warnNodes = warnings.map(function (adapter, index) {
          const title = adapter.title || adapter.id || ''
          const expected = adapter.expectedVersion ? String(adapter.expectedVersion) : t('versionUnknown')
          const actual = adapter.actualVersion ? String(adapter.actualVersion) : t('versionUnknown')
          return h('div', {
            className: 'sa-warning',
            role: 'note',
            key: String(adapter.id || title || 'adapter') + '-' + index,
          },
            h(IconAlert, { size: 16, className: 'sa-warning-icon' }),
            h('span', null, tf(t, 'versionWarnDetail', { title: title, expected: expected, actual: actual }))
          )
        })
        function renderWsNode(node) {
          const ws = node.ws
          const index = node.index
          const wsPath = ws && typeof ws.path === 'string' ? ws.path : ''
          const title = workspaceTitle(ws)
          const wsKey = workspaceKey(wsPath, platform)
          const rule = effectiveRule(rules, wsPath, platform)
          const ruleKey = rule
            ? workspaceKey(typeof rule.key === 'string' ? rule.key : (typeof rule.path === 'string' ? rule.path : ''), platform)
            : ''
          const visible = visibleForRule(rule, config, skill.name)
          const autoOn = visible && autoForRule(rule, config, skill.name, skillAdapters)
          const inherited = !!(rule && ruleKey !== wsKey)
          const globalVisible = !rule && visible && globalVisibleFor(config, skill.name)
          const rowKey = (ws && ws.workspaceId) || wsPath || ('ws-' + index)
          const switchLabel = tf(t, 'skillSwitchAria', { skill: skill.name, workspace: title })
          const inheritHint = inherited
            ? tf(t, 'wsInheritedFrom', { path: rule.path || rule.key || '' })
            : (globalVisible ? t('wsGlobalDefault') : '')
          const rowChildren = [
            h('div', { className: 'sa-ws-row', key: 'row' },
              h('div', { className: 'sa-ws-info' },
                h('div', { className: 'sa-ws-title' }, title),
                h('div', { className: 'sa-ws-path', title: wsPath }, wsPath),
                inheritHint ? h('div', { className: 'sa-ws-note' }, inheritHint) : null
              ),
              h('button', {
                type: 'button',
                role: 'switch',
                'aria-checked': visible ? 'true' : 'false',
                'aria-label': switchLabel,
                title: switchLabel,
                className: 'sa-switch',
                disabled: busy,
                onClick: function () { handleToggleSkill(ws, !visible) },
              }, h('span', { className: 'sa-switch-thumb', 'aria-hidden': 'true' }))
            ),
          ]
          if (skillAdapters.length > 0) {
            if (!visible) {
              rowChildren.push(h('div', { className: 'sa-hook-row sa-hook-row-muted', key: 'hook' },
                h('span', { className: 'sa-hook-label' }, t('hookLabel')),
                h('span', { className: 'sa-hook-hint' }, t('hookUnopened'))
              ))
            } else {
              const hint = autoOn ? t('hookAutoHint') : t('hookManualHint')
              const groupLabel = tf(t, 'hookGroupAria', { skill: skill.name, workspace: title })
              rowChildren.push(h('div', { className: 'sa-hook-row', key: 'hook' },
                h('span', { className: 'sa-hook-label' }, t('hookLabel')),
                h('div', { className: 'sa-segmented', role: 'radiogroup', 'aria-label': groupLabel },
                  h('button', {
                    type: 'button',
                    role: 'radio',
                    'aria-checked': !autoOn ? 'true' : 'false',
                    className: 'sa-seg-btn',
                    disabled: busy,
                    onClick: function () { handleSetHook(ws, false) },
                  }, t('hookManual')),
                  h('button', {
                    type: 'button',
                    role: 'radio',
                    'aria-checked': autoOn ? 'true' : 'false',
                    className: 'sa-seg-btn',
                    disabled: busy,
                    onClick: function () { handleSetHook(ws, true) },
                  }, t('hookAuto'))
                ),
                h('span', { className: 'sa-hook-hint' }, hint)
              ))
            }
          } else {
            rowChildren.push(h('div', { className: 'sa-hook-row sa-hook-row-muted', key: 'hook' },
              h('span', { className: 'sa-hook-label' }, t('hookLabel')),
              h('span', { className: 'sa-hook-hint' }, t('noHook'))
            ))
          }
          return h('div', { className: 'sa-ws-node', key: rowKey },
            h('div', { className: 'sa-ws', key: rowKey }, rowChildren),
            node.children.length > 0
              ? h('div', { className: 'sa-ws-children' }, node.children.map(renderWsNode))
              : null
          )
        }
        const wsTree = buildWorkspaceTree(workItems, platform)
        const wsNodes = wsTree.map(renderWsNode)
        const wsSection = h('div', { className: 'sa-section' },
          h('div', { className: 'sa-section-head' },
            h('h3', { className: 'sa-section-title' }, t('workspacesTitle')),
            h('p', { className: 'sa-section-hint' }, t('workspacesHint'))
          ),
          workItems.length === 0
            ? h('div', { className: 'sa-empty sa-empty-inline' },
                h('p', { className: 'sa-empty-text' }, t('noWorkspaces'))
              )
            : h('div', { className: 'sa-ws-tree' }, wsNodes)
        )
        const dangerZone = deleteConfirm
          ? h('div', { className: 'sa-confirm', role: 'group', 'aria-label': t('deleteConfirmLabel') },
              h('p', { className: 'sa-confirm-text' }, tf(t, 'deleteConfirmText', { name: skill.name })),
              error && error.scope === 'delete' ? h('div', { className: 'sa-inline-error', role: 'alert' }, error.message) : null,
              h('div', { className: 'sa-confirm-actions' },
                h('button', {
                  type: 'button',
                  className: 'sa-btn sa-btn-outline sa-btn-sm',
                  onClick: cancelDelete,
                  disabled: busy,
                  autoFocus: true,
                }, t('cancel')),
                h('button', {
                  type: 'button',
                  className: 'sa-btn sa-btn-danger-solid sa-btn-sm',
                  onClick: handleDeleteSkill,
                  disabled: busy,
                }, pending && pending.key === 'delete-skill' ? t('deleting') : t('confirmDelete'))
              )
            )
          : h('button', {
              type: 'button',
              className: 'sa-btn sa-btn-danger sa-btn-sm',
              onClick: function () {
                setDeleteConfirm(true)
                setUpdateConfirm(false)
                setError(function (prev) { return prev && (prev.scope === 'delete' || prev.scope === 'update') ? null : prev })
              },
              disabled: busy,
            }, h(IconTrash, { size: 14 }), h('span', null, t('deleteSkill')))

        return h('section', { className: 'sa-detail', 'aria-label': t('detailLabel') },
          h('div', { className: 'sa-detail-head' },
            h('span', { className: 'sa-detail-icon', 'aria-hidden': 'true' }, h(SkillGlyph, { size: 26 })),
            h('div', { className: 'sa-detail-heading' },
              h('div', { className: 'sa-detail-title-row' },
                h('h2', { className: 'sa-detail-name' }, skill.name),
                h('span', { className: 'sa-badge', title: badge.title },
                  h('span', { className: 'sa-dot ' + badge.dot, 'aria-hidden': 'true' }),
                  badge.text
                )
              ),
              h('div', { className: 'sa-detail-meta' }, skillMetaText(t, skill))
            )
          ),
          h('p', { className: 'sa-description' }, description),
          facts,
          warnNodes.length > 0 ? h('div', { className: 'sa-warnings' }, warnNodes) : null,
          renderUpstreamSection(skill),
          wsSection,
          h('div', { className: 'sa-danger-zone' }, dangerZone)
        )
      }

      function renderSources() {
        const sourceCards = sources.map(function (source, index) {
          const id = source.id != null ? String(source.id) : ''
          const srcPath = source.path != null ? String(source.path) : ''
          const requested = source.requestedPath != null ? String(source.requestedPath) : ''
          const errorsList = asArray(source.errors)
          const warningsList = asArray(source.warnings)
          const isProtected = source.protected === true
          const isConfirming = !isProtected && removeConfirm === id
          const children = [
            h('div', { className: 'sa-source-head', key: 'head' },
              h('div', { className: 'sa-source-title-row' },
                h('span', { className: 'sa-source-id' }, id),
                h('span', { className: 'sa-tag' },
                  h('span', { className: 'sa-dot ' + (source.exists === false ? 'sa-dot-error' : 'sa-dot-ok'), 'aria-hidden': 'true' }),
                  source.exists === false ? t('sourceMissing') : t('sourceExists')
                ),
                h('span', { className: 'sa-tag' }, tf(t, 'sourceRank', { rank: source.rank != null ? source.rank : '' })),
                isProtected
                  ? h('span', { className: 'sa-tag', title: t('sourceProtected') },
                      h('span', { className: 'sa-dot sa-dot-brand', 'aria-hidden': 'true' }),
                      t('sourceProtectedTag')
                    )
                  : null,
                source.source ? h('span', { className: 'sa-tag' }, String(source.source)) : null
              ),
              isProtected
                ? null
                : h('div', { className: 'sa-source-actions' },
                    h('button', {
                      type: 'button',
                      className: 'sa-btn sa-btn-danger sa-btn-sm',
                      'aria-label': tf(t, 'removeSourceAria', { id: id }),
                      onClick: function () {
                        setRemoveConfirm(id)
                        setError(function (prev) { return prev && prev.scope === 'top' ? null : prev })
                      },
                      disabled: busy,
                    }, h(IconTrash, { size: 14 }), h('span', null, t('removeSource')))
                  )
            ),
            h('div', { className: 'sa-source-path', key: 'path' }, srcPath),
            requested && requested !== srcPath
              ? h('div', { className: 'sa-source-requested', key: 'requested' }, t('requestedPathLabel') + ': ' + requested)
              : null,
            isProtected
              ? h('div', { className: 'sa-source-protected', key: 'protected' },
                  h(IconLock, { size: 14 }),
                  h('span', null, t('sourceProtected'))
                )
              : null,
            h('div', { className: 'sa-source-meta', key: 'meta' },
              h('span', null, tf(t, 'sourceSkillCount', { count: source.skillCount != null ? source.skillCount : 0 })),
              h('span', null, tf(t, 'sourceShadowedCount', { count: source.shadowed != null ? source.shadowed : 0 }))
            ),
            errorsList.length > 0 ? h('div', { className: 'sa-diag', key: 'errors' },
              h('div', { className: 'sa-diag-title' },
                h('span', { className: 'sa-dot sa-dot-error', 'aria-hidden': 'true' }),
                t('sourceErrors')
              ),
              h('ul', { className: 'sa-diag-list' }, errorsList.map(function (message, errorIndex) {
                return h('li', { key: 'e' + errorIndex }, String(message))
              }))
            ) : null,
            warningsList.length > 0 ? h('div', { className: 'sa-diag', key: 'warnings' },
              h('div', { className: 'sa-diag-title' },
                h('span', { className: 'sa-dot sa-dot-warn', 'aria-hidden': 'true' }),
                t('sourceWarnings')
              ),
              h('ul', { className: 'sa-diag-list' }, warningsList.map(function (warn, warningIndex) {
                const text = typeof warn === 'string'
                  ? warn
                  : (warn && typeof warn === 'object'
                      ? [warn.path, warn.message].filter(Boolean).map(String).join(': ')
                      : String(warn))
                return h('li', { key: 'w' + warningIndex }, text)
              }))
            ) : null,
            isConfirming ? h('div', {
              className: 'sa-confirm',
              role: 'group',
              'aria-label': tf(t, 'removeConfirmLabel', { id: id }),
              key: 'confirm',
            },
              h('p', { className: 'sa-confirm-text' }, tf(t, 'removeConfirmText', { id: id })),
              h('div', { className: 'sa-confirm-actions' },
                h('button', {
                  type: 'button',
                  className: 'sa-btn sa-btn-outline sa-btn-sm',
                  onClick: function () { setRemoveConfirm(null) },
                  disabled: busy,
                  autoFocus: true,
                }, t('cancel')),
                h('button', {
                  type: 'button',
                  className: 'sa-btn sa-btn-danger-solid sa-btn-sm',
                  onClick: function () { handleRemoveSource(id) },
                  disabled: busy,
                }, pending && pending.key === 'remove-source' ? t('removing') : t('confirmRemove'))
              )
            ) : null,
          ]
          return h('div', { className: 'sa-source-card', key: id || ('source-' + index) }, children)
        })
        const addSourceForm = h('form', { className: 'sa-source-form', onSubmit: handleAddSource },
          h('div', { className: 'sa-section-head' },
            h('h3', { className: 'sa-section-title' }, t('addSourceTitle')),
            h('p', { className: 'sa-section-hint' }, t('addSourceHint'))
          ),
          h('div', { className: 'sa-form-row' },
            h('label', { className: 'sa-field sa-field-grow' },
              h('span', { className: 'sa-field-label' }, t('addSourceLabel')),
              h('input', {
                type: 'text',
                className: 'sa-input',
                value: sourcePath,
                onChange: function (event) { setSourcePath(event.target.value) },
                placeholder: t('addSourcePlaceholder'),
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
              })
            ),
            h('button', {
              type: 'submit',
              className: 'sa-btn sa-btn-primary',
              disabled: busy,
            }, h(IconPlus, { size: 16 }), h('span', null, pending && pending.key === 'add-source' ? t('adding') : t('addSource')))
          )
        )
        return h('div', {
          role: 'tabpanel',
          id: 'sa-panel-sources',
          'aria-labelledby': 'sa-tab-sources',
          className: 'sa-tabpanel',
        },
          h('p', { className: 'sa-intro' }, t('sourcesIntro')),
          addSourceForm,
          sources.length === 0
            ? h('div', { className: 'sa-empty' },
                h(IconFolder, { size: 24 }),
                h('div', { className: 'sa-state-title' }, t('sourceEmptyTitle')),
                h('p', { className: 'sa-empty-text' }, t('sourceEmptyText'))
              )
            : h('div', { className: 'sa-source-list' }, sourceCards)
        )
      }

      return h('div', { className: 'sa-page' },
        styleEl,
        h('div', { className: 'sa-content', 'aria-busy': busy ? 'true' : 'false' },
          renderHeader(),
          renderBanner(),
          tab === 'installed' ? renderInstalled() : renderSources()
        )
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(function () { return ctx.locale.register(NS, { zh: zh, en: en }) }, 'skill-admin: locale dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(function () {
          return ctx.slots.inject('sidebar.panellist', function () {
            return ctx.slots.register({
              name: 'sidebar.panellist',
              id: 'skills',
              order: 5,
              label: function () { return t('panel') },
              locale: NS,
            }, SkillsPanelIcon)
          })
        }, 'skill-admin: sidebar entry')
        ctx.effect(function () {
          return ctx.slots.inject('main', function () {
            return ctx.slots.register({
              name: 'main',
              key: 'skills',
              locale: NS,
            }, SkillsPage)
          })
        }, 'skill-admin: main panel')
      },
    }
  },
})
