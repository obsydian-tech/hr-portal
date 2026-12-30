/**
 * NH-463 (HD-06): the tab is opened first, while the tap still counts, and then sent to the link (LESSONS, ONB-15). Gives the link, for the
 * "If no new tab opened, use this link." line. A link that cannot be had closes the empty tab and throws.
 */
export async function openFile(link: () => Promise<string>, hash = ''): Promise<string> {
  const tab = window.open('', '_blank');
  try {
    const url = `${await link()}${hash}`;
    if (tab) { tab.opener = null; tab.location.replace(url); }
    return url;
  } catch (e) {
    tab?.close();
    throw e;
  }
}
