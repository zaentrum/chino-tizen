// The app's version, for settings' about and for bug reports: the one the TV
// installs, which config.xml names (the widget element's `version`).
//
// Pure: appVersion.test.ts runs it under node --test.

/** The widget's version in `xml`, the text of config.xml; "" where it names
 *  none. */
export function versionOf(xml: string): string {
  const widget = /<widget\b[^>]*?\sversion="([^"]*)"/.exec(xml);
  return widget ? widget[1] : '';
}

/** The version a bug report names (@/feedback/bugReporter): the same, and
 *  "dev" for a build whose config.xml names none. */
export function reportVersion(xml: string): string {
  return versionOf(xml) || 'dev';
}
