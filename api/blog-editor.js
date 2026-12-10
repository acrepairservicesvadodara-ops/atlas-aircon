const { handleEditor } = require('../server/blog-editor.cjs');

module.exports = (req, res) => handleEditor(req, res);
