module.exports = async () => {
  const { dashboardHeader } = await import("../../scripts/content/ui/dashboard.mjs");
  return {
    dashboard: dashboardHeader("forms"),
    permalink: (process.env.SPONSOR_FORMS === "true" || process.env.SPONSOR_ADMIN === "true") ? "/admin/forms/" : false,
    eleventyExcludeFromCollections: true,
    sitemap: { ignore: true }
  };
};
