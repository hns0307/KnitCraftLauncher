/** These checks materialize paths from the Windows layout planner on the host filesystem. */
export const windowsInstallation = {
  skip: process.platform !== 'win32' && 'Requires a real Windows drive-letter game directory',
};

/** OwnerGuard uses the Windows exclusive-file protocol, including crash recovery. */
export const windowsOwner = {
  skip: process.platform !== 'win32' && 'Requires the Windows file ownership guard',
};

/** The protected distribution helper only supports Windows x64 and a fixed NTFS volume. */
export const nativeDistribution = {
  skip: (process.platform !== 'win32' || process.arch !== 'x64') && 'Requires the Windows x64 native distribution helper and fixed NTFS',
};
