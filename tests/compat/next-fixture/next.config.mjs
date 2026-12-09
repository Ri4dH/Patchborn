// mysql2 is not on Next's default server-external list: keep it external so the SDK's
// require hook sees it load (pg already is). Documented in the quickstart.
export default { serverExternalPackages: ["mysql2", "@patchborn/node"] };
