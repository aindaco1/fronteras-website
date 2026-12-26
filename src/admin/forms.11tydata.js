module.exports = {
  permalink: (process.env.SPONSOR_FORMS === "true" || process.env.SPONSOR_ADMIN === "true") ? "/admin/forms/" : false,
  eleventyExcludeFromCollections: true,
  sitemap: { ignore: true }
};
