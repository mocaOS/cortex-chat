const translations = {
  en: {
    // Chat UI
    askAi: "Ask AI",
    askAnything: "Ask anything...",
    deepResearchPlaceholder: "Ask a complex question for deep research...",
    chat: "Chat",
    deepResearch: "Deep Research",
    newChat: "New Chat",
    settings: "Settings",
    streamResponses: "Stream responses",
    collectionScope: "Collection scope",
    allCollections: "All collections",
    docs: "docs",
    docsCount: "{count} docs",
    sourcesFoundSoFar: "Found {count} sources so far",
    thinking: "Thinking",
    steps: "steps",
    researchAreas: "Research areas:",
    relevance: "Relevance",
    rerank: "Rerank",
    emptyTitle: "Ask Cortex",
    emptyDescription:
      "Formulate any question that you have about the Contents of this Cortex Knowledge Graph.",
    today: "Today",
    yesterday: "Yesterday",
    previous7Days: "Previous 7 Days",
    older: "Older",
    deleteChat: "Delete chat",
    untitledChat: "New Chat",
    copy: "Copy",
    copied: "Copied",
    regenerate: "Regenerate",
    editMessage: "Edit message",
    saveAndResend: "Save & send",
    goodResponse: "Good answer",
    badResponse: "Bad answer",
    // Backend answer-quality flags (refused / truncated on the done frame)
    answerTruncated:
      "This answer was cut short at the length limit. Regenerate it or narrow the question.",
    answerRefused:
      "This question was declined by the safety filter. Rephrase it as a plain question about the content.",
    // refusal_source (backend 2026-09-15+): which safeguard fired
    promptGuardLabel: "Prompt guard",
    answerRefusedHeuristic:
      "The prompt-injection safeguard blocked this question before any search ran because it matched an instruction-like pattern. Nothing was retrieved. Rephrase it as a plain question about the content.",
    answerRefusedClassifier:
      "The prompt-injection safeguard's classifier flagged this question and blocked it before any search ran. Nothing was retrieved. This can be a false positive. Rephrase the question, or ask an admin to tune the prompt guard.",
    answerRefusedModel:
      "The assistant declined this as an instruction-like request rather than a question about the content. Rephrase it as a plain question.",
    pinned: "Pinned",
    pinChat: "Pin chat",
    unpinChat: "Unpin chat",
    exportChat: "Export as Markdown",
    downloadMessage: "Download as Markdown",
    searchChats: "Search chats",
    noChatsFound: "No chats found",
    exportRoleUser: "You",
    exportRoleAssistant: "Assistant",
    sources: "Sources",
    back: "Back",

    // Personalities (assistant personas; SOUL.md is the technical format)
    soulDefault: "Default",
    soulsManage: "Manage personalities",
    soulActive: "Active personality",
    soulsTitle: "Personalities",
    soulsAddTitle: "Add personality",
    soulsAdd: "Add personality",
    soulsEmpty: "No personalities yet.",
    soulScopeBuiltin: "Built-in",
    soulScopeGlobal: "Global",
    soulScopeGroup: "Group",
    soulScopePersonal: "Personal",
    soulVerified: "Verified",
    soulVerifiedSigner: "Verified signer",
    soulExport: "Export SOUL.md",
    soulDelete: "Delete",
    soulDeleteConfirm: "Delete this personality?",
    soulTabWrite: "Upload file",
    soulTabUrl: "Import from URL",
    soulTabDescribe: "Generate",
    soulContentLabel: "SOUL.md content",
    soulContentPlaceholder:
      "Paste or write the SOUL.md here — who is this assistant, how does it speak, what must it never do?",
    soulUploadFile: "Upload .md file",
    soulSave: "Save personality",
    soulUrlLabel: "SOUL.md URL",
    soulUrlHint:
      "A URL serving a SOUL.md file. Signed files are verified automatically.",
    soulImport: "Import",
    soulDescribeLabel: "Describe the personality",
    soulDescribePlaceholder:
      "e.g. An assistant for our support team that answers politely, cites the documentation, and always ends with clear next steps…",
    soulGenerate: "Generate Now",
    soulBuilderConnecting: "Connecting…",
    soulBuilderResearching: "Researching the knowledge base…",
    soulBuilderLog: "Research",
    soulRefineLabel: "What should change?",
    soulRefinePlaceholder: "e.g. make the tone more formal",
    soulRefine: "Refine",
    soulRegenerate: "Regenerate",
    soulUse: "Use this personality",
    soulEdit: "Edit",
    soulEditTitle: "Edit personality",
    soulEditHint:
      "Edit the SOUL.md directly — the frontmatter drives the UI: name, description, the starters list (the suggested-question cards), and an optional default collection. Changes apply to the next message in every chat using this personality.",
    soulStartersHelpTitle: "Suggested questions",
    soulStartersHelp:
      "The question cards shown on a new chat with this personality come from the starters: list in the frontmatter at the top of the file — one question per dash line:",
    soulStartersHelpExample:
      "starters:\n  - How do I get started?\n  - What can you help me with?",

    // Voice
    voiceDictate: "Dictate",
    voiceStopRecording: "Stop recording",
    voiceReadAloud: "Read aloud",
    voiceStopAudio: "Stop audio",
    voiceInsecureContext:
      "The microphone needs a secure connection — open the app via HTTPS (or localhost).",
    voiceMicDenied: "Microphone access was denied.",
    voiceMicBlocked:
      "Microphone access is blocked for this site — click the icon next to the address bar, allow the microphone, then reload.",
    voiceNoMic: "No microphone found on this device.",
    voiceTranscribeFailed: "Transcription failed — please try again.",

    // Projects
    projects: "Projects",
    projectNew: "New project",
    projectNewChat: "New chat in project",
    projectShare: "Share project",
    projectEdit: "Edit project",
    projectDelete: "Delete project",
    projectDeleteConfirm:
      "Delete this project? Chats are kept and move back to their authors' chat lists.",
    projectNoChats: "No chats yet.",
    projectNewTitle: "New project",
    projectEditTitle: "Edit project",
    projectNameLabel: "Name",
    projectNamePlaceholder: "e.g. Website relaunch",
    projectSoulLabel: "Personality",
    projectCollectionLabel: "Collection",
    projectInstructionsLabel: "Instructions",
    projectInstructionsPlaceholder:
      "Optional context for every chat in this project, e.g. \"Answers relate to the 2026 website relaunch. Prefer the latest concept documents.\"",
    projectInstructionsHint:
      "Sent invisibly with every question in this project — like a shared briefing for the assistant.",
    projectShareTitle: "Share",
    projectShareHint:
      "Members see all chats in this project and can add their own. Only you can change the project itself.",
    projectSharePlaceholder: "Search groups and people…",
    readOnlyChatNotice: "A teammate's chat — read-only.",
    duplicateToContinue: "Duplicate to continue",
    moveToSharedProjectConfirm:
      "This project is shared — all members will be able to read this chat's entire history and continue the conversation. Move it?",
    researching: "Researching",
    searchingKnowledge: "Searching the knowledge base",
    generatingResponse: "Writing the answer",
    connecting: "Connecting",
    stillWorking: "Still working — complex questions can take a moment.",
    searchingAllCollections: "Searching across all collections",
    searchingInCollection: "Searching in:",
    loadingDocument: "Loading document…",
    stop: "Stop",
    send: "Send",
    toggleSidebar: "Toggle sidebar",
    close: "Close",
    support: "Support",
    supportUrlLabel: "Support link URL",
    supportTooltipLabel: "Support button tooltip",
    supportLinkHint:
      "Shown as a help icon in the top-right header, opens in a new tab. Leave the URL empty to hide the button. Accepts http(s):// or mailto: links.",
    errorPrefix: "Error",
    requestCancelled: "Request was cancelled.",
    unknownError: "Unknown error",
    rateLimited:
      "The system is handling a lot of requests right now. Please wait about {seconds} seconds and try again.",
    rateLimitedNoTime:
      "The system is handling a lot of requests right now. Please wait a moment and try again.",
    quotaExhausted:
      "This workspace's monthly usage limit has been reached. It resets on {date}.",
    serverStorageFull:
      "The server is out of storage space. Ask an administrator to free up disk space, then try again.",

    // Auth / login
    email: "Email",
    password: "Password",
    signIn: "Sign in",
    signingIn: "Signing in…",
    signOut: "Sign out",
    loginFailed: "Sign in failed",
    forgotPassword: "Forgot password?",
    forgotPasswordHeading: "Reset your password",
    forgotPasswordDescription:
      "Enter your email and we'll send you a link to reset your password.",
    forgotPasswordSubmit: "Send reset link",
    forgotPasswordSending: "Sending…",
    forgotPasswordSent:
      "If that email is registered, we've sent a reset link. Check your inbox.",
    backToSignIn: "Back to sign in",
    resetPasswordHeading: "Choose a new password",
    resetPasswordNew: "New password (min. 8 characters)",
    resetPasswordConfirm: "Confirm new password",
    resetPasswordSubmit: "Set new password",
    resetPasswordSaving: "Saving…",
    resetPasswordSuccess: "Password updated. You can now sign in.",
    resetPasswordMismatch: "Passwords don't match.",
    resetPasswordInvalid:
      "This reset link is invalid or has expired. Request a new one.",
    resetPasswordCheckingLink: "Checking link…",

    // Demo mode
    demoNotice:
      "Public demo — sign-in is prefilled, just press Sign in. Chats are stored only in this browser.",
    demoStorageNote: "Demo mode — chats are stored in this browser.",

    // SSO (OIDC)
    ssoSignIn: "Continue with Single Sign-On",
    ssoDivider: "or",
    oidcError:
      "Single Sign-On failed. Please try again or contact your administrator.",
    oidcErrorUnverified:
      "Your email address isn't verified at the identity provider, so it can't be linked to an existing account. Contact your administrator.",
    oidcErrorSuperadmin: "This account can't sign in with Single Sign-On.",
    loginOidcOnly: "Password sign-in is disabled — use Single Sign-On.",

    // Self-registration
    createAccount: "Create account",
    registerHeading: "Create your account",
    registerPasswordLabel: "Password (min. 8 characters)",
    registerConfirmLabel: "Confirm password",
    registerSubmit: "Sign up",
    registerSubmitting: "Signing up…",
    registerSuccess:
      "Registration received — an admin needs to approve your account before you can sign in.",
    registerEmailTaken: "This email is already registered.",
    registerRateLimited: "Please wait a moment before trying again.",
    registerFailed: "Registration failed. Please try again.",
    passwordsMatch: "Passwords match",
    loginPendingApproval:
      "Your account is awaiting approval by an administrator.",
    showPassword: "Show password",
    hidePassword: "Hide password",
    usersTab: "Users",
    registrationsTab: "Registrations",
    registrationsEmpty: "No pending registrations.",
    tableRegistered: "Registered",
    confirmRegistrationTitle: "Approve {email}",
    confirmRegistrationHint:
      "The group determines which collections the new user can chat with. Without a group, they can sign in but can't chat.",
    confirmRegistration: "Confirm",
    confirmingRegistration: "Confirming…",
    registrationApproved: "{email} has been approved.",
    registrationApprovedNoEmail:
      "Approved — but the confirmation email could not be sent.",
    deleteRegistrationConfirm: "Delete the registration for {email}?",
    sendResetEmail: "Send reset email",
    sendResetEmailConfirm: "Send a password reset email to {email}?",
    sendResetEmailSent: "Reset email sent to {email}.",
    sendResetEmailFailed: "Could not send reset email.",

    // Navigation / account
    profile: "Profile",
    uploadDocuments: "Upload documents",
    admin: "Admin",
    backToChat: "← Back to chat",
    chatArrow: "Chat →",
    noGroupAssigned:
      "Your account has no group assigned. Ask an administrator to place you in a group to start chatting.",

    // Profile page
    profileHeading: "Profile",
    profileSignedInAs: "Signed in as",
    avatar: "Avatar",
    chooseImage: "Choose image",
    remove: "Remove",
    avatarHint: "PNG, JPEG, WebP or GIF. Max 2 MiB. Displayed as a square.",
    username: "Username",
    saved: "Saved.",
    saving: "Saving…",
    save: "Save",
    saveFailed: "Save failed",
    uploadFailed: "Upload failed",
    removeFailed: "Remove failed",
    currentPassword: "Current password",
    newPasswordMin: "New password (min. 8 characters)",
    changePassword: "Change password",
    passwordUpdated: "Password updated. Other sessions have been signed out.",

    // Upload page
    uploadDocumentsHeading: "Upload documents",
    uploadDescription:
      "Pick a collection and upload one or more documents. You'll get a confirmation when the files are received. Processing happens in the background and isn't shown here.",
    noUploadPermission: "You do not have upload permission.",
    collection: "Collection",
    noCollectionsAvailable: "No collections available",
    file: "File",
    supportedFormats:
      "Documents (PDF, DOCX, XLSX, PPTX, HTML, Markdown, LaTeX, XML, EPUB), images (PNG, JPG, TIFF, BMP), audio (WAV, MP3) and subtitles (VTT).",
    uploading: "Uploading…",
    uploadingProgress: "Uploading {current} of {total}…",
    upload: "Upload",
    fileUploaded: '"{name}" uploaded.',
    filesUploaded: "{count} files uploaded.",
    uploadPartial: "{ok} of {total} files uploaded.",
    fileStatusUploading: "Uploading",
    fileStatusDone: "Uploaded",
    fileStatusError: "Failed",
    fileStatusSkipped: "Skipped",
    fileTooLarge: "File is too large. Maximum size is {max}.",

    // Web Import (MDHarvest / crawl4ai)
    webImportModeFile: "File",
    webImportModeWeb: "Web Import",
    webImportDescription:
      "Paste web page URLs to harvest into a collection. Each page is crawled, cleaned to markdown, and ingested like an uploaded document. Processing happens in the background.",
    webImportUrls: "URLs",
    webImportUrlsPlaceholder: "https://example.com/article\nhttps://example.com/guide",
    webImportContentFilter: "Content filter",
    webImportFilterReadable: "Readable — main content only",
    webImportFilterFullPage: "Full page — everything",
    webImportFilterRelevance: "Relevance-ranked — by query",
    webImportRelevanceQuery: "Relevance query",
    webImportRelevanceQueryPlaceholder: "Keep passages about…",
    webImportDiscover: "Discover links",
    webImportDiscoverHint:
      "Enter a page URL to find same-site links, then pick which ones to add.",
    webImportDiscovering: "Discovering…",
    webImportNoLinks: "No same-site links found on that page.",
    webImportAddSelected: "Add {count} selected",
    webImportDiscoverFailed: "Could not discover links.",
    webImportSubmit: "Import {count} from web",
    webImportImporting: "Importing…",
    webImportStarting: "Starting web import…",
    webImportFailed: "Web import could not be started.",
    webImportTaskFailed: "Web import failed.",
    webImportDone: "Imported {imported} of {total}.",
    webImportSuccessHint: "The new documents are ready to search and explore.",
    webImportFailedCount: "{failed} URL(s) could not be crawled.",

    // Admin navigation
    adminNavOverview: "Overview",
    adminNavUsers: "Users",
    adminNavGroups: "User groups",
    adminNavContentRoles: "Content roles",
    adminNavAssistants: "Personalities",
    adminSoulsHeading: "Personalities",
    adminSoulsDescription:
      "Assistant personalities available in chat — built-in, global, and per group. Each personality is a portable SOUL.md file.",
    soulName: "Name",
    soulScope: "Visibility",
    soulStatus: "Status",
    soulEnabled: "Active",
    soulDisabled: "Disabled",
    soulRemove: "Remove",
    soulRestore: "Restore",
    soulDisable: "Disable",
    soulVisibility: "Visibility",
    selectGroup: "Select group…",
    adminNavSettings: "Settings",

    // Admin: shared
    loading: "Loading…",
    failedToLoad: "Failed to load",
    cancel: "Cancel",
    edit: "Edit",
    delete: "Delete",
    actions: "Actions",
    name: "Name",
    description: "Description",
    descriptionOptional: "Description (optional)",

    // Admin dashboard
    overview: "Overview",
    overviewDescription:
      "Snapshot of system activity. Use the side nav to manage users, groups, and content roles.",
    range: "Range",
    last7Days: "Last 7 days",
    last30Days: "Last 30 days",
    last90Days: "Last 90 days",
    kpiUsers: "Users",
    kpiGroups: "Groups",
    kpiUploaders: "Uploaders",
    kpiActive: "Active",
    kpiLogins: "Logins",
    kpiMessages: "Messages",
    kpiFeedback: "Feedback + / −",
    kpiUploads: "Uploads",
    dailyActivity: "Daily activity",
    legendMessages: "Messages",
    legendLogins: "Logins",
    legendUploads: "Uploads",
    tabTopUsers: "Top users",
    tabLoginHistory: "Login history",
    tableUser: "User",
    tableMessages: "Messages",
    tableLogins: "Logins",
    tableLastLogin: "Last login",
    noMessagesInRange: "No messages in this range.",
    deletedUser: "deleted user",
    tableWhen: "When",
    tableResult: "Result",
    tableIp: "IP",
    tableUserAgent: "User-Agent",
    noEvents: "No events.",
    resultOk: "OK",
    resultFail: "FAIL",
    showingRange: "Showing {from}–{to}",
    newer: "Newer",
    olderBtn: "Older",

    // Admin users
    usersHeading: "Users",
    usersDescription:
      "Each user signs in with their email + password and inherits the chat scope of their assigned group.",
    newUser: "New user",
    tableEmail: "Email",
    tableUsername: "Username",
    tableGroup: "Group",
    tableRole: "Role",
    roleSuperadmin: "superadmin",
    roleAdmin: "admin",
    roleUser: "user",
    roleHint:
      "Admins can create and delete regular users and manage all admin screens, but cannot manage other admin accounts.",
    lastSeen: "Last seen {when}",
    groupNone: "None",
    deleteUserConfirm: "Delete user {email}? This also deletes their chat history.",
    failedToDelete: "Failed to delete",
    editUserTitle: "Edit user — {email}",
    newUserTitle: "New user",
    saveChanges: "Save changes",
    createUser: "Create user",
    usernameOptional: "Username (optional)",
    newPasswordLeaveBlank: "New password (leave blank to keep)",
    noGroupOption: "— No group (no chat access) —",
    passwordRequiredForNew: "Password is required for new users.",

    // Admin groups
    groupsHeading: "User groups",
    groupsDescription:
      "Groups bundle users under a read-only backend key scoped to a set of collections. Each user belongs to exactly one group.",
    newGroup: "New group",
    tableMembers: "Members",
    tableCollections: "Collections",
    noGroupsYet: "No groups yet.",
    scopedCount: "{count} scoped",
    deleteGroupConfirm:
      "Delete this group? The backend API key will be revoked and members will lose chat access.",
    editGroupTitle: "Edit group — {name}",
    newGroupTitle: "New group",
    createGroup: "Create group",
    collections: "Collections",
    accessAllCollections: "Access to all collections",
    noCollectionsFromBackend:
      "No collections returned from Cortex.",
    docsBadge: "{count} docs",

    // Admin content roles
    contentRolesHeading: "Content roles",
    contentRolesDescriptionBefore:
      "Grant individual users permission to upload documents to selected collections. Each role mints a backend key with",
    contentRolesDescriptionAfter: "permission.",
    manage: "manage",
    grantRole: "Grant role",
    grantRoleTitle: "Grant content role",
    grantRoleDisabledHint:
      "No eligible users left — all non-admin users already have a content role.",
    noRolesYet: "No content roles granted yet.",
    tableGranted: "Granted",
    revoke: "Revoke",
    revokeRoleConfirm:
      "Revoke upload permission for {email}? The backend key will be deleted.",
    failedToRevoke: "Failed to revoke",
    allCollectionsLabel: "All collections",
    collectionsForUser: "Collections this user can upload to",

    // Admin settings
    settingsHeading: "Settings",
    settingsDescription:
      "Branding and default language for the chat system. Shown in the header, login page, browser tab, meta description, and the chat landing page.",
    logoLabel: "Logo",
    uploadLogo: "Upload logo",
    removeLogoConfirm:
      "Remove the custom logo and fall back to the default?",
    failedToRemove: "Failed to remove",
    logoHint:
      "SVG, PNG, JPEG, or WebP. Max 1 MiB. Wide logos render best; they appear in the header, sidebar, and on the login page.",
    accentColorLabel: "Accent color",
    accentColorHint:
      "Used for primary buttons, links, citation badges, and active states. Hex (e.g. #cba236) or any CSS color function such as oklch().",
    pageTitle: "Page title",
    pageDescription: "Page description",
    defaultLabel: "Default:",
    defaultLanguage: "Default language",
    langEnglish: "English",
    langGerman: "Deutsch (du-Form)",
    localeHint:
      "Applies to every user of the chat system. Reload required for already-open tabs.",
    defaultChatModeLabel: "Default chat mode",
    defaultChatModeHint:
      "Mode the chat starts in for every user — on page load and each new chat. Users can still switch per conversation.",
    starterPromptsLabel: "Starter prompts",
    starterPromptsHint:
      "One question per line, up to 4. Shown as clickable cards on the empty chat screen for every assistant — a selected personality's own suggested questions appear first, these follow. Leave empty to show only the personality's.",
    starterPromptsPlaceholder:
      "What documents are in this knowledge base?\nSummarize the latest report.",
    resetTitleDescription: "Reset title & description",
    resetTitleDescriptionConfirm: "Reset title and description to defaults?",
    cortexAnalyticsLabel: "Cortex chat analytics",
    cortexAnalyticsHint:
      "Injected as the first entry of every backend conversation. Not visible in the chat UI. Use the variables on the right.",
    cortexAnalyticsPlaceholder:
      "<cortexchatanalytics>\nThis conversation was held by $userEmail\n</cortexchatanalytics>",
    cortexAnalyticsVariablesHeading: "Available variables",
    registrationNotifyLabel: "Registration notifications",
    registrationNotifyHint:
      "One email per line. Leave empty to disable. These addresses are notified whenever someone registers and is awaiting approval.",
    registrationNotifyEmailOff:
      "Email is not configured (SMTP_HOST unset), so no notifications will be sent until it is.",
    registrationNotifyPlaceholder: "alice@example.com\nops-team@example.com",

    // Upload page tabs
    documentManagementHeading: "Document Management",
    documentManagementDescription:
      "Upload files, manage your documents, run the processing pipeline, and organize collections.",
    tabUpload: "Upload",
    tabDocuments: "Documents",
    tabProcessing: "Processing",
    tabCollections: "Collections",

    // Documents tab
    documentsHeading: "Documents",
    documentsDescription:
      "All documents in Cortex. Reprocess to rerun extraction after a config change; delete removes the document and cleans up orphaned entities.",
    documentsShowing: "Showing {shown} of {total} documents",
    loadMoreDocuments: "Load more ({remaining} more)",
    tableFilename: "Filename",
    tableStatus: "Status",
    tableSource: "Source",
    tableCreated: "Created",
    reprocess: "Reprocess",
    reprocessing: "Reprocessing…",
    processPending: "Process pending",
    processingPending: "Starting…",
    noDocuments: "No documents yet. Upload a file to get started.",
    deleteDocument: "Delete document",
    deleteDocumentWarning:
      "This removes the document, its chunks, and any entities/communities that become orphaned. Type the filename to confirm.",
    deleteDocumentConfirmLabel: "Filename to confirm",
    deleting: "Deleting…",
    reprocessQueued: "Reprocess queued.",
    pendingQueued: "Pending queue started.",
    degradedBadge: "Degraded",
    degradedNoEntities: "0 entities extracted",
    degradedUnembedded: "{count} chunks missing embeddings",
    injectionFlaggedBadge: "Injection flagged",
    noContentBadge: "No content",
    protectedBadge: "Protected",
    noContentNote: "No content could be extracted from this file.",
    protectedNote:
      "The PDF is password-protected. Upload a decrypted copy to ingest it.",
    enrichmentTierD: "Tier D",
    enrichmentEmbedded: "Embedded",
    enrichmentBasic: "Basic",
    enrichmentPartial: "Partial",
    enrichmentLowSignal: "Low signal",
    enrichmentEnriching: "Enriching",
    enrichmentTooltip: "Cortex enrichment: {status}",

    // Processing tab
    processingHeading: "Knowledge base processing",
    processingDescription:
      "Orchestrate the knowledge graph pipeline. Phase A (entity + within-doc relationships) runs automatically when a document is uploaded. Phase B (cross-document) and community detection/summarization run on demand.",
    kpiDocuments: "Documents",
    kpiChunks: "Chunks",
    kpiEntities: "Entities",
    kpiRelationships: "Relationships",
    kpiCommunities: "Communities",
    kpiPendingTasks: "Pending tasks",
    monthlyUsageLabel: "Monthly usage",
    monthlyUsageValue: "{used} / {limit} units",
    monthlyUsageBreakdown: "{query} chat · {processing} processing",
    kpiDiskFree: "Disk free (MB)",
    stepExtractionTitle: "Phase A — Entity extraction",
    stepExtractionDescription:
      "Runs automatically per document after upload. Use Process pending to kick off any queued documents.",
    stepRelationshipsTitle: "Phase B — Cross-document relationships",
    stepRelationshipsDescription:
      "Discovers relationships that span multiple documents. Rebuild deletes batch-analysis relationships before re-running.",
    stepCommunitiesTitle: "Communities",
    stepCommunitiesDescription:
      "Detects clusters of closely-related entities and generates LLM summaries. Run detect first, then summarize.",
    runAnalyze: "Analyze relationships",
    runRebuild: "Rebuild relationships",
    runningAnalyze: "Running…",
    runDetect: "Detect communities",
    runSummarize: "Summarize communities",
    detecting: "Detecting…",
    summarizing: "Summarizing…",
    rebuildConfirmTitle: "Rebuild relationships?",
    rebuildConfirmBody:
      "This deletes all batch-analysis relationships and re-runs cross-document discovery from scratch. Per-document relationships are preserved.",
    rebuild: "Rebuild",
    runningTasks: "Running tasks",
    noRunningTasks: "Nothing running.",
    taskStarted: "Task started.",
    taskProgress: "Progress",
    cleanupOrphaned: "Cleanup orphaned entities",
    cleanupConfirmTitle: "Cleanup orphaned entities?",
    cleanupConfirmBody:
      "Removes entities and communities that are no longer referenced by any document. Safe to run after deleting documents.",
    cleanupQueued: "Cleanup queued.",

    // Pipeline state
    phaseStatusIdle: "idle",
    phaseStatusQueued: "queued",
    phaseStatusRunning: "running",
    phaseStatusReady: "ready",
    phaseStatusFailed: "failed",
    phaseStep: "Step {n}",
    pipelineBusy: "Pipeline is busy — some actions are paused until current work finishes.",
    pipelineIdle: "Pipeline is idle.",
    tasksInPhase: "{count} task",
    tasksInPhasePlural: "{count} tasks",
    pendingDocsLabel: "{count} pending",
    otherTasks: "Other tasks",
    blockedByExtraction: "Wait for entity extraction to finish.",
    blockedByRelationships: "Wait for relationship analysis to finish.",
    blockedByCommunities: "Wait for community detection to finish.",
    blockedByPipelineBusy: "Pipeline is busy — wait for current work to finish.",
    blockedNoCommunities: "No communities detected yet — run Detect first.",
    blockedNoPending: "Nothing pending.",
    blockedDocProcessing: "Document is still processing.",
    processingStartedHint: "Processing starts in the background. Track progress in the Processing tab.",

    // Collections tab
    collectionsHeading: "Collections",
    collectionsDescription:
      "Create and manage collections in Cortex. Deleting a collection unlinks its documents but the documents themselves are preserved.",
    newCollection: "New collection",
    newCollectionTitle: "New collection",
    createCollection: "Create collection",
    renameCollectionTitle: "Rename collection",
    noCollectionsYet: "No collections yet.",
    tableDocuments: "Documents",
    rename: "Rename",
    deleteCollectionTitle: "Delete collection",
    deleteCollectionWarning:
      "{count} documents will be unlinked from this collection. Documents themselves are preserved and can be reassigned. Type the collection name to confirm.",
    deleteCollectionEmptyBody:
      "This collection has no documents. Type the collection name to confirm.",
    deleteCollectionConfirmLabel: "Collection name to confirm",
    collectionCreated: "Collection created.",
    collectionRenamed: "Collection renamed.",
    collectionDeleted: "Collection deleted.",
  },
  de: {
    // Chat UI
    askAi: "KI fragen",
    askAnything: "Frag etwas...",
    deepResearchPlaceholder: "Stelle eine komplexe Frage für Deep Research...",
    chat: "Chat",
    deepResearch: "Deep Research",
    newChat: "Neuer Chat",
    settings: "Einstellungen",
    streamResponses: "Antworten streamen",
    collectionScope: "Sammlungsbereich",
    allCollections: "Alle Sammlungen",
    docs: "Dok.",
    docsCount: "{count} Dok.",
    sourcesFoundSoFar: "Bisher {count} Quellen gefunden",
    thinking: "Denkt nach",
    steps: "Schritte",
    researchAreas: "Recherchebereiche:",
    relevance: "Relevanz",
    rerank: "Rerank",
    emptyTitle: "Ask Cortex",
    emptyDescription:
      "Formuliere jede Frage, die du zu den Inhalten dieses Cortex Knowledge Graph hast.",
    today: "Heute",
    yesterday: "Gestern",
    previous7Days: "Letzte 7 Tage",
    older: "Älter",
    deleteChat: "Chat löschen",
    untitledChat: "Neuer Chat",
    copy: "Kopieren",
    copied: "Kopiert",
    regenerate: "Neu generieren",
    editMessage: "Nachricht bearbeiten",
    saveAndResend: "Speichern & senden",
    goodResponse: "Gute Antwort",
    badResponse: "Schlechte Antwort",
    // Backend answer-quality flags (refused / truncated on the done frame)
    answerTruncated:
      "Diese Antwort wurde am Längenlimit abgeschnitten. Generiere sie neu oder grenze die Frage ein.",
    answerRefused:
      "Diese Frage wurde vom Sicherheitsfilter abgelehnt. Formuliere sie als einfache Frage zum Inhalt.",
    // refusal_source (backend 2026-09-15+): which safeguard fired
    promptGuardLabel: "Prompt Guard",
    answerRefusedHeuristic:
      "Der Prompt-Injection-Schutz hat diese Frage vor der Suche blockiert, weil sie einem anweisungsähnlichen Muster entspricht. Es wurde nichts abgerufen. Formuliere sie als einfache Frage zum Inhalt.",
    answerRefusedClassifier:
      "Der Klassifikator des Prompt-Injection-Schutzes hat diese Frage markiert und vor der Suche blockiert. Es wurde nichts abgerufen. Das kann ein Fehlalarm sein. Formuliere die Frage um oder bitte einen Admin, den Prompt Guard anzupassen.",
    answerRefusedModel:
      "Der Assistent hat dies als anweisungsähnliche Anfrage und nicht als Frage zum Inhalt abgelehnt. Formuliere sie als einfache Frage.",
    pinned: "Angepinnt",
    pinChat: "Chat anpinnen",
    unpinChat: "Chat lösen",
    exportChat: "Als Markdown exportieren",
    downloadMessage: "Als Markdown herunterladen",
    searchChats: "Chats durchsuchen",
    noChatsFound: "Keine Chats gefunden",
    exportRoleUser: "Du",
    exportRoleAssistant: "Assistent",
    sources: "Quellen",
    back: "Zurück",

    // Personalities (Assistenten-Personas; SOUL.md bleibt der technische Begriff)
    soulDefault: "Standard",
    soulsManage: "Persönlichkeiten verwalten",
    soulActive: "Aktive Persönlichkeit",
    soulsTitle: "Persönlichkeiten",
    soulsAddTitle: "Persönlichkeit hinzufügen",
    soulsAdd: "Persönlichkeit hinzufügen",
    soulsEmpty: "Noch keine Persönlichkeiten.",
    soulScopeBuiltin: "Integriert",
    soulScopeGlobal: "Global",
    soulScopeGroup: "Gruppe",
    soulScopePersonal: "Persönlich",
    soulVerified: "Verifiziert",
    soulVerifiedSigner: "Verifizierter Signer",
    soulExport: "SOUL.md exportieren",
    soulDelete: "Löschen",
    soulDeleteConfirm: "Diese Persönlichkeit löschen?",
    soulTabWrite: "Datei hochladen",
    soulTabUrl: "Von URL importieren",
    soulTabDescribe: "Generieren",
    soulContentLabel: "SOUL.md Inhalt",
    soulContentPlaceholder:
      "SOUL.md hier einfügen oder schreiben — wer ist dieser Assistent, wie spricht er, was darf er nie tun?",
    soulUploadFile: ".md-Datei hochladen",
    soulSave: "Persönlichkeit speichern",
    soulUrlLabel: "SOUL.md-URL",
    soulUrlHint:
      "Eine URL, die eine SOUL.md-Datei bereitstellt. Signierte Dateien werden automatisch verifiziert.",
    soulImport: "Importieren",
    soulDescribeLabel: "Beschreibe die Persönlichkeit",
    soulDescribePlaceholder:
      "z. B. Ein Assistent für unser Support-Team, der höflich antwortet, die Dokumentation zitiert und immer mit klaren nächsten Schritten endet…",
    soulGenerate: "Jetzt generieren",
    soulBuilderConnecting: "Verbinde…",
    soulBuilderResearching: "Durchsucht die Wissensdatenbank…",
    soulBuilderLog: "Recherche",
    soulRefineLabel: "Was soll sich ändern?",
    soulRefinePlaceholder: "z. B. formellerer Ton",
    soulRefine: "Verfeinern",
    soulRegenerate: "Neu generieren",
    soulUse: "Diese Persönlichkeit verwenden",
    soulEdit: "Bearbeiten",
    soulEditTitle: "Persönlichkeit bearbeiten",
    soulEditHint:
      "Bearbeite die SOUL.md direkt — das Frontmatter steuert die UI: Name, Beschreibung, die starters-Liste (die Startfragen-Karten) und eine optionale Standard-Collection. Änderungen gelten ab der nächsten Nachricht in jedem Chat mit dieser Persönlichkeit.",
    soulStartersHelpTitle: "Startfragen",
    soulStartersHelp:
      "Die Fragen-Karten, die ein neuer Chat mit dieser Persönlichkeit anzeigt, kommen aus der starters:-Liste im Frontmatter am Anfang der Datei — eine Frage pro Bindestrich-Zeile:",
    soulStartersHelpExample:
      "starters:\n  - Wie starte ich?\n  - Wobei kannst du mir helfen?",

    // Voice
    voiceDictate: "Diktieren",
    voiceStopRecording: "Aufnahme stoppen",
    voiceReadAloud: "Vorlesen",
    voiceStopAudio: "Audio stoppen",
    voiceInsecureContext:
      "Das Mikrofon benötigt eine sichere Verbindung — öffne die App über HTTPS (oder localhost).",
    voiceMicDenied: "Mikrofonzugriff wurde verweigert.",
    voiceMicBlocked:
      "Der Mikrofonzugriff ist für diese Seite blockiert — klicke auf das Symbol neben der Adressleiste, erlaube das Mikrofon und lade die Seite neu.",
    voiceNoMic: "Kein Mikrofon auf diesem Gerät gefunden.",
    voiceTranscribeFailed: "Transkription fehlgeschlagen — bitte erneut versuchen.",

    // Projects
    projects: "Projekte",
    projectNew: "Neues Projekt",
    projectNewChat: "Neuer Chat im Projekt",
    projectShare: "Projekt teilen",
    projectEdit: "Projekt bearbeiten",
    projectDelete: "Projekt löschen",
    projectDeleteConfirm:
      "Dieses Projekt löschen? Chats bleiben erhalten und wandern zurück in die Chat-Listen ihrer Autoren.",
    projectNoChats: "Noch keine Chats.",
    projectNewTitle: "Neues Projekt",
    projectEditTitle: "Projekt bearbeiten",
    projectNameLabel: "Name",
    projectNamePlaceholder: "z. B. Website-Relaunch",
    projectSoulLabel: "Persönlichkeit",
    projectCollectionLabel: "Collection",
    projectInstructionsLabel: "Anweisungen",
    projectInstructionsPlaceholder:
      "Optionaler Kontext für jeden Chat in diesem Projekt, z. B. \"Antworten beziehen sich auf den Website-Relaunch 2026. Bevorzuge die neuesten Konzeptdokumente.\"",
    projectInstructionsHint:
      "Wird unsichtbar mit jeder Frage in diesem Projekt mitgesendet — wie ein gemeinsames Briefing für den Assistenten.",
    projectShareTitle: "Teilen",
    projectShareHint:
      "Mitglieder sehen alle Chats in diesem Projekt und können eigene hinzufügen. Nur du kannst das Projekt selbst ändern.",
    projectSharePlaceholder: "Gruppen und Personen suchen…",
    readOnlyChatNotice: "Chat einer Kollegin oder eines Kollegen — nur lesbar.",
    duplicateToContinue: "Duplizieren & fortsetzen",
    moveToSharedProjectConfirm:
      "Dieses Projekt ist geteilt — alle Mitglieder können den gesamten Verlauf dieses Chats lesen und die Unterhaltung fortsetzen. Verschieben?",
    researching: "Recherchiert",
    searchingKnowledge: "Durchsucht die Wissensdatenbank",
    generatingResponse: "Schreibt die Antwort",
    connecting: "Verbindet",
    stillWorking: "Arbeitet noch — komplexe Fragen können einen Moment dauern.",
    searchingAllCollections: "Suche in allen Sammlungen",
    searchingInCollection: "Suche in:",
    loadingDocument: "Dokument wird geladen…",
    stop: "Stoppen",
    send: "Senden",
    toggleSidebar: "Seitenleiste umschalten",
    close: "Schließen",
    support: "Support",
    supportUrlLabel: "Support-Link URL",
    supportTooltipLabel: "Tooltip des Support-Buttons",
    supportLinkHint:
      "Wird als Hilfe-Symbol oben rechts angezeigt und öffnet sich in einem neuen Tab. Lass die URL leer, um den Button auszublenden. Erlaubt http(s):// oder mailto:-Links.",
    errorPrefix: "Fehler",
    requestCancelled: "Anfrage wurde abgebrochen.",
    unknownError: "Unbekannter Fehler",
    rateLimited:
      "Das System verarbeitet gerade viele Anfragen. Bitte warte etwa {seconds} Sekunden und versuch es dann erneut.",
    rateLimitedNoTime:
      "Das System verarbeitet gerade viele Anfragen. Bitte warte einen Moment und versuch es dann erneut.",
    quotaExhausted:
      "Das monatliche Nutzungslimit dieses Workspace ist erreicht. Es wird am {date} zurückgesetzt.",
    serverStorageFull:
      "Der Server hat keinen freien Speicherplatz mehr. Bitte einen Administrator, Speicherplatz freizugeben, und versuch es dann erneut.",

    // Auth / login
    email: "E-Mail",
    password: "Passwort",
    signIn: "Anmelden",
    signingIn: "Melde an…",
    signOut: "Abmelden",
    loginFailed: "Anmeldung fehlgeschlagen",
    forgotPassword: "Passwort vergessen?",
    forgotPasswordHeading: "Passwort zurücksetzen",
    forgotPasswordDescription:
      "Gib deine E-Mail ein und wir senden dir einen Link zum Zurücksetzen deines Passworts.",
    forgotPasswordSubmit: "Link senden",
    forgotPasswordSending: "Sende…",
    forgotPasswordSent:
      "Falls diese E-Mail registriert ist, haben wir einen Link zum Zurücksetzen gesendet. Sieh in deinem Postfach nach.",
    backToSignIn: "Zurück zur Anmeldung",
    resetPasswordHeading: "Neues Passwort wählen",
    resetPasswordNew: "Neues Passwort (mind. 8 Zeichen)",
    resetPasswordConfirm: "Neues Passwort bestätigen",
    resetPasswordSubmit: "Neues Passwort setzen",
    resetPasswordSaving: "Speichert…",
    resetPasswordSuccess: "Passwort aktualisiert. Du kannst dich jetzt anmelden.",
    resetPasswordMismatch: "Die Passwörter stimmen nicht überein.",
    resetPasswordInvalid:
      "Dieser Link ist ungültig oder abgelaufen. Fordere einen neuen an.",
    resetPasswordCheckingLink: "Prüfe Link…",

    // Demo-Modus
    demoNotice:
      "Öffentliche Demo — die Anmeldung ist vorausgefüllt, klick einfach auf Anmelden. Chats werden nur in diesem Browser gespeichert.",
    demoStorageNote: "Demo-Modus — Chats werden in diesem Browser gespeichert.",

    // SSO (OIDC)
    ssoSignIn: "Mit Single Sign-On fortfahren",
    ssoDivider: "oder",
    oidcError:
      "Single Sign-On fehlgeschlagen. Versuch es erneut oder wende dich an deinen Administrator.",
    oidcErrorUnverified:
      "Deine E-Mail-Adresse ist beim Identity Provider nicht verifiziert und kann daher nicht mit einem bestehenden Konto verknüpft werden. Wende dich an deinen Administrator.",
    oidcErrorSuperadmin:
      "Dieses Konto kann sich nicht per Single Sign-On anmelden.",
    loginOidcOnly:
      "Die Anmeldung mit Passwort ist deaktiviert — nutze Single Sign-On.",

    // Selbstregistrierung
    createAccount: "Konto erstellen",
    registerHeading: "Konto erstellen",
    registerPasswordLabel: "Passwort (mind. 8 Zeichen)",
    registerConfirmLabel: "Passwort bestätigen",
    registerSubmit: "Registrieren",
    registerSubmitting: "Registriere…",
    registerSuccess:
      "Registrierung eingegangen — ein Admin muss dein Konto freischalten, bevor du dich anmelden kannst.",
    registerEmailTaken: "Diese E-Mail-Adresse ist bereits registriert.",
    registerRateLimited:
      "Bitte warte einen Moment, bevor du es erneut versuchst.",
    registerFailed: "Registrierung fehlgeschlagen. Bitte versuche es erneut.",
    passwordsMatch: "Passwörter stimmen überein",
    loginPendingApproval:
      "Dein Konto wartet auf die Freischaltung durch einen Administrator.",
    showPassword: "Passwort anzeigen",
    hidePassword: "Passwort verbergen",
    usersTab: "Benutzer",
    registrationsTab: "Registrierungen",
    registrationsEmpty: "Keine offenen Registrierungen.",
    tableRegistered: "Registriert",
    confirmRegistrationTitle: "{email} freischalten",
    confirmRegistrationHint:
      "Die Gruppe bestimmt, mit welchen Collections der neue Benutzer chatten kann. Ohne Gruppe ist die Anmeldung möglich, aber kein Chat.",
    confirmRegistration: "Bestätigen",
    confirmingRegistration: "Bestätige…",
    registrationApproved: "{email} wurde freigeschaltet.",
    registrationApprovedNoEmail:
      "Freigeschaltet — aber die Bestätigungs-E-Mail konnte nicht gesendet werden.",
    deleteRegistrationConfirm: "Registrierung von {email} löschen?",
    sendResetEmail: "Reset-E-Mail senden",
    sendResetEmailConfirm:
      "Eine E-Mail zum Zurücksetzen des Passworts an {email} senden?",
    sendResetEmailSent: "Reset-E-Mail an {email} gesendet.",
    sendResetEmailFailed: "Reset-E-Mail konnte nicht gesendet werden.",

    // Navigation / account
    profile: "Profil",
    uploadDocuments: "Dokumente hochladen",
    admin: "Admin",
    backToChat: "← Zurück zum Chat",
    chatArrow: "Chat →",
    noGroupAssigned:
      "Deinem Konto ist keine Gruppe zugewiesen. Bitte einen Administrator, dich einer Gruppe hinzuzufügen, um zu chatten.",

    // Profile page
    profileHeading: "Profil",
    profileSignedInAs: "Angemeldet als",
    avatar: "Avatar",
    chooseImage: "Bild auswählen",
    remove: "Entfernen",
    avatarHint: "PNG, JPEG, WebP oder GIF. Max. 2 MiB. Wird quadratisch angezeigt.",
    username: "Benutzername",
    saved: "Gespeichert.",
    saving: "Speichert…",
    save: "Speichern",
    saveFailed: "Speichern fehlgeschlagen",
    uploadFailed: "Upload fehlgeschlagen",
    removeFailed: "Entfernen fehlgeschlagen",
    currentPassword: "Aktuelles Passwort",
    newPasswordMin: "Neues Passwort (mind. 8 Zeichen)",
    changePassword: "Passwort ändern",
    passwordUpdated: "Passwort aktualisiert. Andere Sitzungen wurden abgemeldet.",

    // Upload page
    uploadDocumentsHeading: "Dokumente hochladen",
    uploadDescription:
      "Wähle eine Sammlung und lade ein oder mehrere Dokumente hoch. Du bekommst eine Bestätigung, sobald die Dateien empfangen wurden. Die Verarbeitung läuft im Hintergrund und wird hier nicht angezeigt.",
    noUploadPermission: "Du hast keine Berechtigung zum Hochladen.",
    collection: "Sammlung",
    noCollectionsAvailable: "Keine Sammlungen verfügbar",
    file: "Datei",
    supportedFormats:
      "Dokumente (PDF, DOCX, XLSX, PPTX, HTML, Markdown, LaTeX, XML, EPUB), Bilder (PNG, JPG, TIFF, BMP), Audio (WAV, MP3) und Untertitel (VTT).",
    uploading: "Lädt hoch…",
    uploadingProgress: "Lädt {current} von {total} hoch…",
    upload: "Hochladen",
    fileUploaded: '„{name}" hochgeladen.',
    filesUploaded: "{count} Dateien hochgeladen.",
    uploadPartial: "{ok} von {total} Dateien hochgeladen.",
    fileStatusUploading: "Lädt hoch",
    fileStatusDone: "Hochgeladen",
    fileStatusError: "Fehlgeschlagen",
    fileStatusSkipped: "Übersprungen",
    fileTooLarge: "Die Datei ist zu groß. Maximalgröße ist {max}.",

    // Web Import (MDHarvest / crawl4ai)
    webImportModeFile: "Datei",
    webImportModeWeb: "Web Import",
    webImportDescription:
      "Füge URLs von Webseiten ein, um sie in eine Collection zu übernehmen. Jede Seite wird gecrawlt, zu Markdown bereinigt und wie ein hochgeladenes Dokument verarbeitet. Die Verarbeitung läuft im Hintergrund.",
    webImportUrls: "URLs",
    webImportUrlsPlaceholder: "https://example.com/artikel\nhttps://example.com/anleitung",
    webImportContentFilter: "Inhaltsfilter",
    webImportFilterReadable: "Lesbar — nur Hauptinhalt",
    webImportFilterFullPage: "Ganze Seite — alles",
    webImportFilterRelevance: "Relevanz — nach Suchbegriff",
    webImportRelevanceQuery: "Relevanz-Suchbegriff",
    webImportRelevanceQueryPlaceholder: "Behalte Passagen über…",
    webImportDiscover: "Links finden",
    webImportDiscoverHint:
      "Gib eine Seiten-URL ein, um Links derselben Domain zu finden, und wähle dann die passenden aus.",
    webImportDiscovering: "Suche…",
    webImportNoLinks: "Keine Links derselben Domain auf dieser Seite gefunden.",
    webImportAddSelected: "{count} ausgewählte hinzufügen",
    webImportDiscoverFailed: "Links konnten nicht gefunden werden.",
    webImportSubmit: "{count} aus dem Web importieren",
    webImportImporting: "Importiere…",
    webImportStarting: "Web Import wird gestartet…",
    webImportFailed: "Web Import konnte nicht gestartet werden.",
    webImportTaskFailed: "Web Import fehlgeschlagen.",
    webImportDone: "{imported} von {total} importiert.",
    webImportSuccessHint: "Die neuen Dokumente stehen zur Suche bereit.",
    webImportFailedCount: "{failed} URL(s) konnten nicht gecrawlt werden.",

    // Admin navigation
    adminNavOverview: "Übersicht",
    adminNavUsers: "Benutzer",
    adminNavGroups: "Benutzergruppen",
    adminNavContentRoles: "Inhaltsrollen",
    adminNavAssistants: "Persönlichkeiten",
    adminSoulsHeading: "Persönlichkeiten",
    adminSoulsDescription:
      "Assistenten-Persönlichkeiten im Chat — integriert, global oder pro Gruppe. Jede Persönlichkeit ist eine portable SOUL.md-Datei.",
    soulName: "Name",
    soulScope: "Sichtbarkeit",
    soulStatus: "Status",
    soulEnabled: "Aktiv",
    soulDisabled: "Deaktiviert",
    soulRemove: "Entfernen",
    soulRestore: "Wiederherstellen",
    soulDisable: "Deaktivieren",
    soulVisibility: "Sichtbarkeit",
    selectGroup: "Gruppe wählen…",
    adminNavSettings: "Einstellungen",

    // Admin: shared
    loading: "Lädt…",
    failedToLoad: "Laden fehlgeschlagen",
    cancel: "Abbrechen",
    edit: "Bearbeiten",
    delete: "Löschen",
    actions: "Aktionen",
    name: "Name",
    description: "Beschreibung",
    descriptionOptional: "Beschreibung (optional)",

    // Admin dashboard
    overview: "Übersicht",
    overviewDescription:
      "Überblick über die Systemaktivität. Nutze die Seitennavigation, um Benutzer, Gruppen und Inhaltsrollen zu verwalten.",
    range: "Zeitraum",
    last7Days: "Letzte 7 Tage",
    last30Days: "Letzte 30 Tage",
    last90Days: "Letzte 90 Tage",
    kpiUsers: "Benutzer",
    kpiGroups: "Gruppen",
    kpiUploaders: "Uploader",
    kpiActive: "Aktiv",
    kpiLogins: "Logins",
    kpiMessages: "Nachrichten",
    kpiFeedback: "Feedback + / −",
    kpiUploads: "Uploads",
    dailyActivity: "Tägliche Aktivität",
    legendMessages: "Nachrichten",
    legendLogins: "Logins",
    legendUploads: "Uploads",
    tabTopUsers: "Top-Benutzer",
    tabLoginHistory: "Login-Verlauf",
    tableUser: "Benutzer",
    tableMessages: "Nachrichten",
    tableLogins: "Logins",
    tableLastLogin: "Letzter Login",
    noMessagesInRange: "Keine Nachrichten in diesem Zeitraum.",
    deletedUser: "Gelöschter Benutzer",
    tableWhen: "Wann",
    tableResult: "Ergebnis",
    tableIp: "IP",
    tableUserAgent: "User-Agent",
    noEvents: "Keine Ereignisse.",
    resultOk: "OK",
    resultFail: "FAIL",
    showingRange: "Zeige {from}–{to}",
    newer: "Neuer",
    olderBtn: "Älter",

    // Admin users
    usersHeading: "Benutzer",
    usersDescription:
      "Jeder Benutzer meldet sich mit seiner E-Mail + Passwort an und erbt den Chat-Bereich seiner zugewiesenen Gruppe.",
    newUser: "Neuer Benutzer",
    tableEmail: "E-Mail",
    tableUsername: "Benutzername",
    tableGroup: "Gruppe",
    tableRole: "Rolle",
    roleSuperadmin: "superadmin",
    roleAdmin: "admin",
    roleUser: "user",
    roleHint:
      "Admins können reguläre Benutzer anlegen und löschen sowie alle Admin-Screens verwalten, jedoch keine anderen Admin-Konten.",
    lastSeen: "Zuletzt gesehen {when}",
    groupNone: "Keine",
    deleteUserConfirm:
      "Benutzer {email} löschen? Dadurch wird auch der Chatverlauf gelöscht.",
    failedToDelete: "Löschen fehlgeschlagen",
    editUserTitle: "Benutzer bearbeiten — {email}",
    newUserTitle: "Neuer Benutzer",
    saveChanges: "Änderungen speichern",
    createUser: "Benutzer anlegen",
    usernameOptional: "Benutzername (optional)",
    newPasswordLeaveBlank: "Neues Passwort (leer lassen zum Beibehalten)",
    noGroupOption: "— Keine Gruppe (kein Chat-Zugriff) —",
    passwordRequiredForNew: "Für neue Benutzer ist ein Passwort erforderlich.",

    // Admin groups
    groupsHeading: "Benutzergruppen",
    groupsDescription:
      "Gruppen bündeln Benutzer unter einem nur-Lesen Backend-Key, der auf eine Menge von Sammlungen beschränkt ist. Jeder Benutzer gehört genau einer Gruppe an.",
    newGroup: "Neue Gruppe",
    tableMembers: "Mitglieder",
    tableCollections: "Sammlungen",
    noGroupsYet: "Noch keine Gruppen.",
    scopedCount: "{count} zugewiesen",
    deleteGroupConfirm:
      "Diese Gruppe löschen? Der Backend-API-Key wird widerrufen und Mitglieder verlieren den Chat-Zugang.",
    editGroupTitle: "Gruppe bearbeiten — {name}",
    newGroupTitle: "Neue Gruppe",
    createGroup: "Gruppe anlegen",
    collections: "Sammlungen",
    accessAllCollections: "Zugriff auf alle Sammlungen",
    noCollectionsFromBackend:
      "Cortex hat keine Sammlungen zurückgegeben.",
    docsBadge: "{count} Dok.",

    // Admin content roles
    contentRolesHeading: "Inhaltsrollen",
    contentRolesDescriptionBefore:
      "Erteile einzelnen Benutzern die Berechtigung, Dokumente in ausgewählte Sammlungen hochzuladen. Jede Rolle erstellt einen Backend-Key mit",
    contentRolesDescriptionAfter: "Berechtigung.",
    manage: "manage",
    grantRole: "Rolle erteilen",
    grantRoleTitle: "Inhaltsrolle erteilen",
    grantRoleDisabledHint:
      "Keine berechtigten Benutzer mehr — alle Nicht-Admin-Benutzer haben bereits eine Inhaltsrolle.",
    noRolesYet: "Noch keine Inhaltsrollen erteilt.",
    tableGranted: "Erteilt",
    revoke: "Widerrufen",
    revokeRoleConfirm:
      "Upload-Berechtigung für {email} widerrufen? Der Backend-Key wird gelöscht.",
    failedToRevoke: "Widerrufen fehlgeschlagen",
    allCollectionsLabel: "Alle Sammlungen",
    collectionsForUser: "Sammlungen, in die dieser Benutzer hochladen darf",

    // Admin settings
    settingsHeading: "Einstellungen",
    settingsDescription:
      "Branding und Standardsprache für das Chat-System. Wird im Header, auf der Login-Seite, im Browser-Tab, in der Meta-Beschreibung und auf der Chat-Startseite angezeigt.",
    logoLabel: "Logo",
    uploadLogo: "Logo hochladen",
    removeLogoConfirm:
      "Benutzerdefiniertes Logo entfernen und auf den Standard zurücksetzen?",
    failedToRemove: "Entfernen fehlgeschlagen",
    logoHint:
      "SVG, PNG, JPEG oder WebP. Max. 1 MiB. Breite Logos werden am besten dargestellt; sie erscheinen im Header, in der Seitenleiste und auf der Login-Seite.",
    accentColorLabel: "Akzentfarbe",
    accentColorHint:
      "Wird für Primärbuttons, Links, Quellen-Badges und aktive Zustände verwendet. Hex (z. B. #cba236) oder beliebige CSS-Farbfunktion wie oklch().",
    pageTitle: "Seitentitel",
    pageDescription: "Seitenbeschreibung",
    defaultLabel: "Standard:",
    defaultLanguage: "Standardsprache",
    langEnglish: "English",
    langGerman: "Deutsch (du-Form)",
    localeHint:
      "Gilt für alle Benutzer des Chat-Systems. Bereits geöffnete Tabs müssen neu geladen werden.",
    defaultChatModeLabel: "Standard-Chat-Modus",
    defaultChatModeHint:
      "Modus, in dem der Chat für alle Benutzer startet — beim Laden der Seite und bei jedem neuen Chat. Benutzer können pro Unterhaltung weiterhin wechseln.",
    starterPromptsLabel: "Startfragen",
    starterPromptsHint:
      "Eine Frage pro Zeile, maximal 4. Werden als klickbare Karten auf dem leeren Chat-Bildschirm für jeden Assistenten angezeigt — die eigenen Startfragen einer gewählten Persönlichkeit erscheinen zuerst, diese danach. Leer lassen, um nur die der Persönlichkeit zu zeigen.",
    starterPromptsPlaceholder:
      "Welche Dokumente enthält diese Wissensdatenbank?\nFasse den neuesten Bericht zusammen.",
    resetTitleDescription: "Titel & Beschreibung zurücksetzen",
    resetTitleDescriptionConfirm:
      "Titel und Beschreibung auf Standard zurücksetzen?",
    cortexAnalyticsLabel: "Cortex Chat Analytics",
    cortexAnalyticsHint:
      "Wird als erster Eintrag jeder Backend-Konversation eingefügt. Wird nicht im Chat-UI angezeigt. Nutze die Variablen rechts.",
    cortexAnalyticsPlaceholder:
      "<cortexchatanalytics>\nDiese Konversation wurde geführt von $userEmail\n</cortexchatanalytics>",
    cortexAnalyticsVariablesHeading: "Verfügbare Variablen",
    registrationNotifyLabel: "Registrierungs-Benachrichtigungen",
    registrationNotifyHint:
      "Eine E-Mail pro Zeile. Leer lassen zum Deaktivieren. Diese Adressen werden benachrichtigt, sobald sich jemand registriert und auf Freigabe wartet.",
    registrationNotifyEmailOff:
      "E-Mail ist nicht konfiguriert (SMTP_HOST fehlt) — es werden keine Benachrichtigungen gesendet, bis das eingerichtet ist.",
    registrationNotifyPlaceholder: "alice@example.com\nops-team@example.com",

    // Upload page tabs
    documentManagementHeading: "Dokumentenverwaltung",
    documentManagementDescription:
      "Dateien hochladen, deine Dokumente verwalten, die Verarbeitungspipeline steuern und Sammlungen organisieren.",
    tabUpload: "Upload",
    tabDocuments: "Dokumente",
    tabProcessing: "Verarbeitung",
    tabCollections: "Sammlungen",

    // Documents tab
    documentsHeading: "Dokumente",
    documentsDescription:
      "Alle Dokumente in Cortex. Mit Reprocess kannst du die Extraktion nach einer Konfigurationsänderung erneut ausführen; Löschen entfernt das Dokument und räumt verwaiste Entities auf.",
    documentsShowing: "{shown} von {total} Dokumenten angezeigt",
    loadMoreDocuments: "Mehr laden ({remaining} weitere)",
    tableFilename: "Dateiname",
    tableStatus: "Status",
    tableSource: "Quelle",
    tableCreated: "Erstellt",
    reprocess: "Reprocess",
    reprocessing: "Reprocessing…",
    processPending: "Ausstehende verarbeiten",
    processingPending: "Starte…",
    noDocuments: "Noch keine Dokumente. Lade eine Datei hoch.",
    deleteDocument: "Dokument löschen",
    deleteDocumentWarning:
      "Das Dokument, seine Chunks und alle dadurch verwaisten Entities/Communities werden entfernt. Gib den Dateinamen zur Bestätigung ein.",
    deleteDocumentConfirmLabel: "Dateiname zur Bestätigung",
    deleting: "Lösche…",
    reprocessQueued: "Reprocess in Warteschlange.",
    degradedBadge: "Beeinträchtigt",
    degradedNoEntities: "0 Entitäten extrahiert",
    degradedUnembedded: "{count} Chunks ohne Embeddings",
    injectionFlaggedBadge: "Injection markiert",
    noContentBadge: "Kein Inhalt",
    protectedBadge: "Geschützt",
    noContentNote: "Aus dieser Datei konnte kein Inhalt extrahiert werden.",
    protectedNote:
      "Das PDF ist passwortgeschützt. Lade eine entschlüsselte Kopie hoch, um es zu verarbeiten.",
    enrichmentTierD: "Tier D",
    enrichmentEmbedded: "Eingebettet",
    enrichmentBasic: "Basis",
    enrichmentPartial: "Teilweise",
    enrichmentLowSignal: "Schwaches Signal",
    enrichmentEnriching: "Anreicherung läuft",
    enrichmentTooltip: "Cortex-Anreicherung: {status}",
    pendingQueued: "Ausstehende Verarbeitung gestartet.",

    // Processing tab
    processingHeading: "Knowledge Base Verarbeitung",
    processingDescription:
      "Steuere die Knowledge-Graph-Pipeline. Phase A (Entities + dokumentinterne Relationen) läuft automatisch beim Upload. Phase B (dokumentübergreifend) und Community-Erkennung/-Zusammenfassung werden manuell ausgelöst.",
    kpiDocuments: "Dokumente",
    kpiChunks: "Chunks",
    kpiEntities: "Entities",
    kpiRelationships: "Relationen",
    kpiCommunities: "Communities",
    kpiPendingTasks: "Offene Tasks",
    monthlyUsageLabel: "Monatliche Nutzung",
    monthlyUsageValue: "{used} / {limit} Einheiten",
    monthlyUsageBreakdown: "{query} Chat · {processing} Verarbeitung",
    kpiDiskFree: "Freier Speicher (MB)",
    stepExtractionTitle: "Phase A — Entity-Extraktion",
    stepExtractionDescription:
      'Läuft automatisch pro Dokument nach dem Upload. Mit „Ausstehende verarbeiten" startest du die Warteschlange manuell.',
    stepRelationshipsTitle: "Phase B — Dokumentübergreifende Relationen",
    stepRelationshipsDescription:
      "Findet Relationen über mehrere Dokumente hinweg. Rebuild löscht die bisherigen Batch-Relationen und startet neu.",
    stepCommunitiesTitle: "Communities",
    stepCommunitiesDescription:
      "Erkennt Cluster eng verbundener Entities und erzeugt LLM-Zusammenfassungen. Erst Detect, dann Summarize ausführen.",
    runAnalyze: "Relationen analysieren",
    runRebuild: "Relationen neu aufbauen",
    runningAnalyze: "Läuft…",
    runDetect: "Communities erkennen",
    runSummarize: "Communities zusammenfassen",
    detecting: "Erkenne…",
    summarizing: "Fasse zusammen…",
    rebuildConfirmTitle: "Relationen neu aufbauen?",
    rebuildConfirmBody:
      "Dabei werden alle Batch-Relationen gelöscht und die dokumentübergreifende Analyse läuft komplett neu. Dokumentinterne Relationen bleiben erhalten.",
    rebuild: "Neu aufbauen",
    runningTasks: "Laufende Tasks",
    noRunningTasks: "Nichts läuft gerade.",
    taskStarted: "Task gestartet.",
    taskProgress: "Fortschritt",
    cleanupOrphaned: "Verwaiste Entities aufräumen",
    cleanupConfirmTitle: "Verwaiste Entities aufräumen?",
    cleanupConfirmBody:
      "Entfernt Entities und Communities, auf die kein Dokument mehr verweist. Sinnvoll nach dem Löschen von Dokumenten.",
    cleanupQueued: "Aufräumen in Warteschlange.",

    // Pipeline state
    phaseStatusIdle: "leer",
    phaseStatusQueued: "wartet",
    phaseStatusRunning: "läuft",
    phaseStatusReady: "bereit",
    phaseStatusFailed: "fehlgeschlagen",
    phaseStep: "Schritt {n}",
    pipelineBusy: "Pipeline ist beschäftigt — einige Aktionen sind pausiert, bis der aktuelle Vorgang beendet ist.",
    pipelineIdle: "Pipeline ist im Leerlauf.",
    tasksInPhase: "{count} Task",
    tasksInPhasePlural: "{count} Tasks",
    pendingDocsLabel: "{count} ausstehend",
    otherTasks: "Weitere Tasks",
    blockedByExtraction: "Warte, bis die Entity-Extraktion beendet ist.",
    blockedByRelationships: "Warte, bis die Relationen-Analyse beendet ist.",
    blockedByCommunities: "Warte, bis die Community-Erkennung beendet ist.",
    blockedByPipelineBusy: "Pipeline ist beschäftigt — warte, bis die aktuelle Arbeit beendet ist.",
    blockedNoCommunities: "Noch keine Communities erkannt — starte zuerst Detect.",
    blockedNoPending: "Nichts in der Warteschlange.",
    blockedDocProcessing: "Dokument wird noch verarbeitet.",
    processingStartedHint:
      "Die Verarbeitung läuft im Hintergrund. Verfolge den Fortschritt im Tab „Verarbeitung“.",

    // Collections tab
    collectionsHeading: "Sammlungen",
    collectionsDescription:
      "Sammlungen in Cortex anlegen und verwalten. Beim Löschen einer Sammlung werden ihre Dokumente entkoppelt, aber die Dokumente selbst bleiben erhalten.",
    newCollection: "Neue Sammlung",
    newCollectionTitle: "Neue Sammlung",
    createCollection: "Sammlung anlegen",
    renameCollectionTitle: "Sammlung umbenennen",
    noCollectionsYet: "Noch keine Sammlungen.",
    tableDocuments: "Dokumente",
    rename: "Umbenennen",
    deleteCollectionTitle: "Sammlung löschen",
    deleteCollectionWarning:
      "{count} Dokumente werden von dieser Sammlung entkoppelt. Die Dokumente selbst bleiben erhalten und können neu zugeordnet werden. Gib den Sammlungsnamen zur Bestätigung ein.",
    deleteCollectionEmptyBody:
      "Diese Sammlung enthält keine Dokumente. Gib den Sammlungsnamen zur Bestätigung ein.",
    deleteCollectionConfirmLabel: "Sammlungsname zur Bestätigung",
    collectionCreated: "Sammlung angelegt.",
    collectionRenamed: "Sammlung umbenannt.",
    collectionDeleted: "Sammlung gelöscht.",
  },
} as const;

export type Locale = keyof typeof translations;
export type TranslationKey = keyof (typeof translations)["en"];

let currentLocale: Locale = "en";
const listeners = new Set<() => void>();

export function setLocale(locale: Locale) {
  if (currentLocale === locale) return;
  currentLocale = locale;
  listeners.forEach((fn) => fn());
}

export function getLocale(): Locale {
  return currentLocale;
}

export function t(
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const raw =
    (translations[currentLocale] as Record<string, string>)[key] ||
    (translations.en as Record<string, string>)[key] ||
    key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name) =>
    name in vars ? String(vars[name]) : `{${name}}`
  );
}

export function __subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
