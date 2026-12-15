/* Node 用の入口。ブラウザでは index.html が同じ順に <script> で読む。 */
'use strict';
require('./dl_parse.js');
require('./dl_compile.js');
require('./dl_ad.js');
require('./dl_exec.js');
require('./dl_print.js');
require('./model.js');
require('./creature.js');
require('./presets.js');
require('./worlds.js');
module.exports = globalThis.AC;
