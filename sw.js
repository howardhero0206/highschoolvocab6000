/* ==========================================================================
   Vocabulary 6000 Lab — Service Worker
   - 作用範圍只限 /highschoolvocab6000/(註冊時 scope './')；不會影響同網域的 GSAT Vocabulary Lab 或其他網站。
   - 快取名稱一律以 vocab6000-lab- 開頭並含版本與組建編號；清理時只刪除本站自己的舊快取，
     絕不刪除 IndexedDB、localStorage 或其他網站的快取(不使用 caches.keys() 後全部刪除)。
   - 檔案清單與 SHA-256 由 tools/build_offline.mjs 產生(下方 GENERATED 區塊)，安裝時逐一驗證，
     任何核心檔案驗證失敗就放棄這次安裝、繼續使用目前版本。
   - 核心檔案：網站程式、官方詞條清單、manifest、題庫索引、已核准級別的摘要。
     分級檔案(各級詳細教材與題庫，EXTRA 第 4 欄為級別)：第一次使用時自動快取，或在「離線與 App」依級別下載／移除。
   - 新版安裝完成後會等待(waiting)，直到學生按「立即更新」才啟用；不會在練習中強制重新整理。
   ========================================================================== */
'use strict';

const PREFIX = 'vocab6000-lab-';
/* ---- BEGIN GENERATED(node tools/build_offline.mjs；請勿手動修改) ---- */
const VERSION = '0.7.0';
const BUILD = '3eb092637622';
const CORE = [
  ["assets/favicon.svg","b71a19e23851190ad7066a8132ec488f1912533352ccc3e87fb86e4e59cdfaf0",190],
  ["assets/icons/apple-touch-icon-180.png","a745aaee9d3aa77761cb4c12fbe9fcceb143984517ed485d3ce28c41cae7ed85",3060],
  ["assets/icons/icon-192.png","bd8093482eecdb649deaab21871a7ce126a67267b379c890e8bbb50cb1945201",5857],
  ["assets/icons/icon-512.png","fa1b74b37db183e6eb4151bd56ce0cefd46ad3509ffd045e9befac39bda0d807",19985],
  ["assets/icons/maskable-192.png","1f5318c050a6dd181aa5bb83a39065ae413ca4d8ac30ca68fd9981b9e1b34907",3045],
  ["assets/icons/maskable-512.png","09d60e422ae60cf42e64351eaa960bc8b49e64e03c5b7f6f75bda771d05f4640",10982],
  ["css/analytics.css","7f133c5f4985797ab88a5d7f6b14f4964cb13f30baa76ded66a7974c4168e1f1",20785],
  ["css/app.css","1c362a34cb64c1cc948831ed8d0b9f769e121a459de7a0947fb63824caf12e5f",59971],
  ["css/flashcards.css","b1ab43ecc8b16220ad67ccc4fa0afc1676fac994aaa427139b7f460785286499",31860],
  ["css/mine.css","287bada83230d084911d578ab182acafefeaf6f6015cbe22860912ec190295ef",17884],
  ["css/planner.css","1f3950b278fce9097e48e52e55fff4f67ab54cecebc002f546084f7530869539",27418],
  ["css/quiz.css","a7d784a5b9fa037c186f328a054bf907a5ffc0f5c237a6e1ac499d95d13a18c4",34705],
  ["css/review.css","dda2eb8c0e50e7b52df087a2a28eb24b20199fcf23af3f00897f6f166f98c370",22886],
  ["css/tools.css","ce4b48ed36dde11dc73028cddb8f0a610c4e99f0f011ccfded6a80a7d1c11e0b",12120],
  ["data/changelog.json","a6f7e2fc25a6ce3efd8b91548a4502adf87ac0ccfeaca21b289c0f278f69ce95",5483],
  ["data/levels/L1/summary.json","b64714c5195f54fe13f3bda365ffbb9f513e7a3d6ff146da92f52f4136dbac28",96078],
  ["data/levels/L2/summary.json","9c50c8ef6927ec95afa796b87983882c58338ee5ad8b3344df30afe500ea9b63",97278],
  ["data/levels/L3/summary.json","76c9f7c68ae272e8d325822ec6796e99f61ee04a99ff98136a49a6ee8ef29ed9",90935],
  ["data/levels/L4/summary.json","8833161991854ee2341749254b077b71adeaa59c2ce63759d91609c0acf6367b",92344],
  ["data/levels/L5/summary.json","b3704553c4fb0e5011f28580ac1b00af60b54a1f0ab1f853d883dab5245d5727",85704],
  ["data/levels/L6/summary.json","06840bd64f48fd2bf6e5d62e625fb942775dd18c6858a6c3d0397fb483c6b32b",85926],
  ["data/manifest.json","bc2a5317479c5364cd0add85dd47b988db5fe681a63d7a2a03026b66f9d1762c",18751],
  ["data/official.json","063cb9d41a77f6074f335feadf28205fcce37402885ea0bbfa56da8dbb161868",342806],
  ["data/quiz/index.json","83a9717ad69825ae393c0d7f9dae5d95625db3ab2aa82ac34e51f6c47b4216f8",58892],
  ["index.html","a3738d0d157bec94bbf1364d3d3948138b5351852baa6b9ec895a2709eff8f05",14597],
  ["js/analytics/advice.js","0ed6c7d2055aa6aba5ce64860dcb18656f15a44f4d0a4aec670e5cc4a9590007",7254],
  ["js/analytics/astore.js","2248037dc7c911b12bb3bc5412525e0ea2c07ee53048e542cd6a5ab9c3d4a6ef",13160],
  ["js/analytics/charts.js","1c05c52f6235c9994eddbfa5bc2213de5bd8f20943281e369bb0039514baa847",15788],
  ["js/analytics/diagnose.js","0ff825d0a99c0349664b8e3a034cbfd67594cfecd663d18af79f76699169b878",11589],
  ["js/analytics/engine.js","b484e50fb2b4bf707a5018e222b24f9006df90e0c6a18d29236cac39164210f6",6631],
  ["js/analytics/facts.js","607abc5763238698070b70fb83f01ef124d0e2eb2486f062ef84f97fb74a97e1",11526],
  ["js/analytics/metrics.js","ae645cf5cb36a08aa37a2460f3f7da7444f5ad4390bbdb010e166030c7ed938a",26996],
  ["js/analytics/range.js","a3d2d625f185a06a5e4ab236c169704969dbff4b696d4caf37a3d30417520ca8",5123],
  ["js/analytics/report.js","e46742a80bd17eaef915f819cc038a20eb2b9838e7cbff2cd5680d80f4a5ea6f",11686],
  ["js/analytics/summary.js","7c0b56fb54d968d33f593f4f323e6e31e64bc05fc5a94a047dcce12aa54d3c07",3375],
  ["js/app.js","1f0cb6fc52065fd7d33ca424cc5830d5190771c970c7de8814545b67bf59a4d7",18050],
  ["js/backup.js","4971a87a69ffaf7938f2c9f97b7bd1d7199fc198bf196fe59e916eab7f4101e9",31380],
  ["js/data.js","8ff7520e0c188ea21c47d5f987f76e0140c0b2c3a9fe31cb6d776b5079adbaf6",17513],
  ["js/datafetch.js","eec514104d8f07d7eaeb45b95928a93103931537857bba76422f8235056f9e1f",3344],
  ["js/flashcards/cloze.js","28316c59d5ccbe652df692e763cf0b86abcead821a353079e953b22316962e40",14042],
  ["js/flashcards/deck.js","5bda0e8e71f7f5f3df5bae6efd19c529d0b3f0677cfea0916576baf29c227e6e",12238],
  ["js/flashcards/fcsettings.js","292411d1dc53cfeb98e1d0a876060ee7dc4f3f292b153dec1d3ff592c6a041bd",4937],
  ["js/flashcards/gesture.js","a61bd869c4252a4ffbed3bc942bf22bebcce5cf178f990556b6a2eacca65151c",4561],
  ["js/flashcards/render.js","5bb6c572149fc64927e6864106466ea8e9c22c18255013e7ea42bfe0149919dc",14339],
  ["js/flashcards/session.js","d7ff0aab49de315d43a7514a1f23e0dd7a942342818eab4e6c153786a18f7d82",6151],
  ["js/flashcards/speech.js","91390ba0d8467cd808c679e27cf95e2f61af1d778905ad7ebbf9c1f9dd195b15",5771],
  ["js/guide.js","fbcb27f1e1ca6a48ef49f099b8a279908c640d82a28661f18f2633880af899ca",5875],
  ["js/ids.js","6145b56706838c6c1e86f87beca779949ef73f871916403683125c5357f25177",4128],
  ["js/levels.js","4d1a1e55d561ad7331b5adcaa0ab8792a0b29c9a2714d5f21e1808935247b102",766],
  ["js/mine/launch.js","5ce8920ea0eb0c7137e597cec9079ce02c91a669e6155f6abae7499fabb411cd",3957],
  ["js/mine/model.js","1e721aa56a72a797ce63520e2a13da60eaa82f675ebb0bfda57a9a97366de83b",13650],
  ["js/mine/mstore.js","d02fa38f024de0acb1b03a95e0f5fa9f9695482f88b2a30f7e58f1f2d7c68c5f",19990],
  ["js/mine/organize.js","dd8e70dc0d30cc6b5acd971ff004caac8bd8f651606816e219634bba5f61a5ec",15864],
  ["js/mine/smart.js","6c5933ea307243fd3ff3f260acf677a729dbea535e52407dd205c3d0b18fa768",7159],
  ["js/namespace.js","052854ce911cd04443a5a18b56e39790911b07b8eb44b6524284760196e76d12",2785],
  ["js/nav.js","a61067e87191469e9baf827e5b60acb17a87babd3343caadeac92bc96cb43c96",4274],
  ["js/planner/activity.js","6908544e26989ed055d94c8f1f4d3a653d0124f39e6a8a059ecec4dc9c0f67f1",6371],
  ["js/planner/calc.js","c79b79f925dd11e5f3d1abfc21f058e1a029c90d6edc78bace5a36469e140f35",32308],
  ["js/planner/engine.js","1e917bdd59074869e9f2b78a40871adcfd21bb3c35c2bd9b34bf8ea1e9a88af9",17601],
  ["js/planner/exam.js","e28db44f88660afd43fad424058bef07f34ff1c6a8f6a0009778c0c469becfff",1723],
  ["js/planner/handoff.js","ad4c7363fadb7e0d4e58155e5c3014ebf0b9a89ea8f8dcc5564088f202fe82f6",1385],
  ["js/planner/insights.js","53e27af7a7a547b173b9f539a47e6fac661d23ae826b67ea0785ff986d8155ae",12078],
  ["js/planner/launch.js","fb688f5f553c088dbd1064e93bc007307e5b2f2575427e722ebb204033f29f3e",4014],
  ["js/planner/model.js","36b33eeb1086c7fb7e9fcccc6f3b41b8fa670ea337a1e6915f89acf34ee76435",22389],
  ["js/planner/pstore.js","9279926fdf774c3a0b2d1c6356aff229dbd1573ac01f1c6f3e03914e4fd1580c",20188],
  ["js/progress.js","33bc52b915a7da69ea98f2743749f723c6e518279dbe72a5ed966d5b00fc93e9",4095],
  ["js/pwa.js","4b95c68ed341692abdd680b9bdd1d8fb224fa0c45c1aa9c53c7d9f2986d82960",17962],
  ["js/quiz/answer.js","19f02eb910c175ae56e5a4d15da5a64192e00af840b70749348839f7a5029b2b",10987],
  ["js/quiz/bank.js","e2d9c6d2303ea7ab62d155b0187a5468d12c74e8d0d7bf95defcb642342f2fcd",11704],
  ["js/quiz/builder.js","f6287abf5ad70567ea0ec8b482020d6ab7f0a1aca56365825dcfbbadc41c4f3b",22932],
  ["js/quiz/derived-ref.js","781f85b3ef225aa72cea4fe50144aabd64420417cab1512e092e08b66981f592",15299],
  ["js/quiz/generate.js","b22c73b8f70af732c4d005ec6b9d604c5b276c73250e711f02a1de273e2be156",41210],
  ["js/quiz/inflect.js","13ee4a750cba7ca03e0cf068f8ecc5b891bcb926d62fb0c2bb47d5a7286e2e56",9099],
  ["js/quiz/lang.js","b9fd1e38053e574d601fde55d7f1377c63efd8c244e39c5152e528cee8cb9934",10144],
  ["js/quiz/notebook.js","c3ef7d5357f838c64f6695b81d682b8e0c0b7458bb9de4931684f697e6e4bf0f",10036],
  ["js/quiz/qsettings.js","fb6c2acca6cd15c3d1875c3b6a6eec17aea04e1a017c4afaa01502c8ff0ddb0a",3465],
  ["js/quiz/qstore.js","25e65e999223bfa346dfb1e430c74cc81525336981b6092e900df2104f7eadb4",29055],
  ["js/quiz/qview.js","efcbccb8bdca352aab6989c5961cd46342577b300e8705bd9f4092d5a3f2da5d",6264],
  ["js/quiz/render.js","3631d9dfa23313c3ffbcbeed1f6cf3694d556ed597cafceb8da26b3ff0439dbc",12615],
  ["js/quiz/results.js","50cb4184b1e6c34fe7390b79cdfedfd693d16eb24eb6476e4889e6a672ab930e",16871],
  ["js/quiz/runner.js","c939d823067f2d988ac77541b2de58d0f0340112726b2c17a760a7e079e80e44",31661],
  ["js/quiz/runtime-format.js","1153e136eeebc49f887dd4d698f4c6988ec5c1b369dc342e2559519d707d7cd2",2096],
  ["js/quiz/scoring.js","50c2fe05a0224d7539b3b0e332fb31af30cea362eed9ae1ef21837d67c1c5fb6",7682],
  ["js/quiz/teacher.js","45420f4a57b85e6176eeec471f49105ba6ba8f6be76cdef5b1bc76575a882f76",27419],
  ["js/quiz/types.js","3cf1606bead135769985ec26ea779db10ee10d34ad20cdcbb7b9838481f6c2ae",7706],
  ["js/quiz/validate.js","b43e40e7645b7d94dd66789e2e6f1f37efe2714bfd51587d10769745fc12c906",10615],
  ["js/reviewlog.js","5ecf39c2933949a7b6f35814e2fbdc7b1e05ef5f18e16fe3e32a0434614a90a8",8085],
  ["js/search.js","94dc3e248f5857eab8202b778e6656947437da7b9ff9186d9f19cc3514322103",11027],
  ["js/settings.js","8b689b70f2d74446c4aa3e175000d13842b5f3f1b697a5bfaa9164a8dd337c4a",6543],
  ["js/site.js","3658438b409c811a43fe4adac65fbef3bfb01fce98a4d2118fb2fa33dbb85971",3175],
  ["js/srs/engine.js","f95d39d31cf6bad7a0cb262ef93ad76d94ee2e207f992c22ab6a05100a5aa340",26654],
  ["js/srs/evidence.js","51a68a1612ef21b5a956962a9397db6986abc05966d49fa85398607b4200519f",3788],
  ["js/srs/fsrs.js","1bdfc4c788b8ffa18aa75039b6bd9b10e073a355de077d702b807c225f0d9188",6325],
  ["js/srs/model.js","7fcaa11857ba696abc70b2f840e3a226ee571cdab971a45f55b55a361b5f3ad9",28854],
  ["js/srs/session.js","645c11544b35cc6c3ba53ebfc719b4db06f4ae131191eb92b63bdc1b554c2c24",7830],
  ["js/srs/settings.js","04b2d99cd58f79c023ff51375e9e57645026205321d3f68895e5aed51e2c0db8",5541],
  ["js/srs/time.js","94bc2656f0cf375d4230ba028e619eef6f8cdac0023cf5275bf15902698b5222",3786],
  ["js/store.js","56d2276145f432f2dd52aed365460ba742c07b08b2ea5c4ba9f9de3243c10ca0",24032],
  ["js/tools/csv.js","10684a419576ecb8b475879186032cbf1dd0f16589684e9a0c40eedf1d732235",2079],
  ["js/tools/export.js","07434f94fb283120906a3f2ede686b25b176b145fa2ab7bacf95b824ccd204b8",8812],
  ["js/ui.js","df9965c7279cb0aeeee82ca2a3a637f9424c6b5c294f718f2d8ae59a387b7162",7847],
  ["js/views/analytics.js","2190087f889412a3189cab6b33d2b79e10c393c4222af61d9354cc750409e186",96470],
  ["js/views/errorbook.js","d08aa3cc11b3d5e415081665be07989914a7abefab86fe33dd14ca2398be01d0",25557],
  ["js/views/flashcards.js","3d55280f12d74ad3be243fe135dd60c1227c5c77dc31d740c632dfadeb026f9d",79103],
  ["js/views/gsat.js","1a569191ce413dda9161c6ab9674c32f22d49c74e8e7fa8717ca954d16b14d8f",14573],
  ["js/views/home.js","79424e63a7dfeda79b021311a24418538362c18522cbdd3c387af7b4fdf1c22c",27689],
  ["js/views/library.js","e5fd348daea3067be763e8f75ec54782a9c25210a5ecaf3f69f92c2e2720c3fd",76459],
  ["js/views/mine.js","4513c4387cb25accadd62072f18e70f6aa8b23afacf8d5bca5f9c256a9341837",19415],
  ["js/views/planner-ui.js","df0ef25c55aa57493fba0fe89ae4437768697dbfe9c8df5a48bd6615f7bece59",10747],
  ["js/views/planner-wizard.js","b201db13435b051e37bd42f9f5af9970774518e988a27c0e7475c060c6fadfab",47806],
  ["js/views/planner.js","570f1ae701eb8bf69cda0dacf0f57c4107977c27c746caac91b11f1ec2eab879",64594],
  ["js/views/quiz.js","9335213eda14f1bf423864830b1315c1a5d843b168397a9fe216612fe511965c",58526],
  ["js/views/review.js","b21f4f0bcf6b828f612b7617eb0d28dc31cabd3b81f807130894e5f826c5e351",108101],
  ["js/views/settings.js","262bb3366245b5609fce2d454a295dfb6e25f39b28a422a9c0854aecdb8ebaf1",59501],
  ["js/views/tools.js","86c1d40ec4b9ed8c6751d49ee6736cc258780691fc8e9ec004224d47a3c16434",41870],
  ["js/voice.js","332be068b9fb341d54979aa8020999167f225fe8026ff5e4746b90dc7ef5b0d0",2640],
  ["manifest.webmanifest","2321abf555cb965bd70b59a6fea7e20501a2c6ff9f10ad39a4b5c160a035a941",1051],
  ["vendor/ts-fsrs-5.4.2/index.mjs","ad4a4b3b7e259fcbf02764454c8f9db4ea3bf5aae2f473198129ecb7728f1a19",61245],
];
const EXTRA = [
  ["data/levels/L1/detail-01.json","fb03c75555f5778060910358191c83c4fbfd62d85ad6fab9f2fa9f673f59357a",188316,1],
  ["data/levels/L1/detail-02.json","9d219225df466c9057e3a8037614be855a94f16e77118f7fa2d3661d335624f8",187268,1],
  ["data/levels/L1/detail-03.json","2c5b3631347beb7ac195f96aacaa645a6e7b9e097aad57d0cee16d2039965123",168673,1],
  ["data/levels/L1/detail-04.json","343342f75c1b4494d7d4a5a22b42a376a3acef0be6bd6549ea8fff25b452e937",127045,1],
  ["data/levels/L1/detail-05.json","6cc2e4c2ad878e733f72fe759a5c76d142c6ce1b161558723bcf1c16cd5bed0c",22144,1],
  ["data/levels/L1/detail-09.json","9b9de79d3e2190893f487344fce4369eb46b6652f90caedc5f4f087698f4acb8",3499,1],
  ["data/levels/L1/text.json","687e6965883bca8f92e32906f3d6aca2ab4a947100ace23e00b6a922364af8f7",169873,1],
  ["data/levels/L2/detail-01.json","445b4c886f11ab90180a7d717c275fa9b2ad565eadedfaff4d9fb1786e7529ce",196864,2],
  ["data/levels/L2/detail-02.json","8c32fcebe413f97677d464ca2c95919b98dc6568376f0e2c1eb83eaf6d256b81",184011,2],
  ["data/levels/L2/detail-03.json","73d7b88287fe119bb14d76dc6c8202e1ac8e5b3b76ac24c7b8a28594d1075b78",159592,2],
  ["data/levels/L2/detail-04.json","ba43408ad6796eaacd50bf6a50d6fd4161891a8014123a4e4278406ed95fec14",118744,2],
  ["data/levels/L2/detail-05.json","f9c9fd94d427e555cd3957542c1c901afa2c187066ab6ec8d1d80c6d864cd8d1",11304,2],
  ["data/levels/L2/detail-06.json","3f39b8db7e3f11c58297adda7f1716f45c89de36123e8efdda17b224ecb7f364",3797,2],
  ["data/levels/L2/detail-09.json","1b5d19c4ddd4190c133005571023bfccd9093b9826dd206374b9ce10ff518036",6254,2],
  ["data/levels/L2/text.json","e3bb3ede3f5c6ba2e0a281eb52a411e869070e53466625b5b2ba3afb0d96b6e3",185631,2],
  ["data/levels/L3/detail-01.json","0ab024f6eb0ad31ed0a3a469fcabfa0432e68a8248a42ed67529b13e969b7782",184957,3],
  ["data/levels/L3/detail-02.json","fab806b5958f01fb8f0dc2b4b581dd4dd539030eb568eff6eeae105ff85ebaf1",179175,3],
  ["data/levels/L3/detail-03.json","745d785537be70609ea414b3d12855f906cbaa9e70ae1d9641dc082771d5cd5b",164984,3],
  ["data/levels/L3/detail-04.json","b5f763415373dd77ed2febc218a0d6cebcb8b89dbb7c4c01b7e026f5054f704b",115048,3],
  ["data/levels/L3/detail-05.json","5da7e62d0746d2c6c0bea993c0ed117f1136f0ab7ba9e2b8226e00c9109de8e8",15919,3],
  ["data/levels/L3/text.json","7c5e0cb161e29f4f68169d7a9421859c81f0980714d3c7a4a9fa50d54bc56792",198025,3],
  ["data/levels/L4/detail-01.json","476c8c7905bbc82558d0e0b35c5871c02e9e8c82a3cce374bc0a7a4c1add747b",188722,4],
  ["data/levels/L4/detail-02.json","5aab1014ce1e35e74aea2cd4e7bd1a7e9bf4a82b39b472100b65dd5946bdc155",164569,4],
  ["data/levels/L4/detail-03.json","c460d345de5408c59e50ad70fb47c436819b862967d17b9e3b6020cb20c6a978",176993,4],
  ["data/levels/L4/detail-04.json","d884686473d656f303c4adab7f7db4721204d8bc4653ddb2b9c216302d0a6e85",115373,4],
  ["data/levels/L4/detail-05.json","b8a67a8fdb7de2c8dfcf65761c0abbab31ce46fcbbe2a3d35b2d023d53ad2682",13717,4],
  ["data/levels/L4/detail-06.json","b6fb48585c6d2bcd6d5d2ec8af9fa86b3e8d3fc6e4538dda49a8ab1c514f654c",3723,4],
  ["data/levels/L4/detail-09.json","0b72022c23710cc0159d720b8a4d5f6b0bde9ef518d0f0efec71fb6e8d560f67",4730,4],
  ["data/levels/L4/text.json","b184217ddd59c766a97d233c0e42aaabf5e91e8977b917f6a6d4f48f35cdc536",217745,4],
  ["data/levels/L5/detail-01.json","f3c73471d96a088db06fd00e69dea965b8335f2a4c03d2a32b1cb6943084dde2",178646,5],
  ["data/levels/L5/detail-02.json","d41441d43d5a4102479e984aee7e6f9c212835618fb833364cc19a9d5f109cc4",162621,5],
  ["data/levels/L5/detail-03.json","0e365a9de088ae7c7a48eb40a77fdc4eb6a266b56ac1e17c785fff1011503294",165374,5],
  ["data/levels/L5/detail-04.json","25d74cb585e3ac3c9516118c6d4b07320fade6284e4b8a74a49b31b56f8328ac",118871,5],
  ["data/levels/L5/detail-05.json","72be607e403d580e43f2d79c90ca20cd7098bd60155ae5909c058606824a5093",14450,5],
  ["data/levels/L5/detail-06.json","ccee3fb5e0b8f322ba490855c33cef6b7c771ee09c0df62ead51ecb31e5b465d",2682,5],
  ["data/levels/L5/detail-07.json","de166644e29cfcd28cf30a6ff5dcf700748e61d6d8e3e1f779700082fbd2bbe8",3704,5],
  ["data/levels/L5/text.json","fe2750725a00876bcd3dc133ef771d42eb00fcaed39001770c6c6c929561d1a6",228068,5],
  ["data/levels/L6/detail-01.json","ea5e2187caa559e41c6ed4af8998146dbd34a7fa9228f29e9f856000cd7a89a7",170588,6],
  ["data/levels/L6/detail-02.json","fa89d1555a6484cfad2c3e9e68578b3a2dd5bf3203e7d4f47adabea4fb46da2b",163863,6],
  ["data/levels/L6/detail-03.json","13f555a9d34617db8c323d78970b5da123d50b2343330edcd4f0871f1a66e028",163565,6],
  ["data/levels/L6/detail-04.json","a32a5f9f91ced06f740d0e37c6c8d1ba87a54b58077b4adf52ead00effd41ebc",125701,6],
  ["data/levels/L6/detail-05.json","0a5329332ef5f5aba8c09f36e47d88eccc05a127f38fa20ef452771b11aa8221",19182,6],
  ["data/levels/L6/detail-08.json","77415a3e7489054d3ac82b3e27b7c542e92f494dce14dc4e4888d101bc703ddb",4887,6],
  ["data/levels/L6/detail-10.json","2200978b468e950af6f35cc1d1c9aafe32b0f73b43f1d8a14d3ab2c42e9c4aa3",2884,6],
  ["data/levels/L6/text.json","029717c663dfea83c38f8338ada841cf48d7c5f1fb19a2e3def579008b75afbb",230227,6],
  ["data/quiz/L1/cloze-choice.json","2a23d7d99a81a36170cba8ca32edd8bbfbf34e8ea899301d1b9c4a80c2177e01",109752,1],
  ["data/quiz/L1/gsat-mock.json","52b41d01efeb8bcd9d77ca773798844a8f3e537f2532d9c6671602d2cad77d18",107885,1],
  ["data/quiz/L1/polysemy.json","c2436641d74ad0242dcf68c77dbe8ad422aa199f0bffcd7545b3a8d16e674ebe",167085,1],
  ["data/quiz/L1/preposition.json","fba7d293d1b32b26a97e8661e9fd80453d56b63afb61ddbda1688171963b6cb3",39338,1],
  ["data/quiz/L1/rare-sense.json","33406e1e49442f1cad0499444ac314b01e0882924c09738b13cc2ea7be64f75b",63608,1],
  ["data/quiz/L2/cloze-choice.json","2242036c8a567ff89b668bf5804bde33065024668b90ea40fb7e04822be8cf13",112513,2],
  ["data/quiz/L2/gsat-mock.json","237d49f1d017d457bef45c0918ab3d0009740046e5b4d3fcfb876c95faad7f16",109177,2],
  ["data/quiz/L2/polysemy.json","64412db898ec28f51964427ccbc8fad242a1a494cc172eace3741d9a09720451",153572,2],
  ["data/quiz/L2/preposition.json","262f17551562076995ab9d5b313e9c564b7dfd51ecbe54520dc6a8473c0b7a2f",18813,2],
  ["data/quiz/L2/rare-sense.json","3b728cb6eb905cf7f9dd03e06d5458605283dc1d7f1b0a78eb26c248d112c286",52188,2],
  ["data/quiz/L3/cloze-choice.json","756d039c904dd65701f879cc28b1847deb230cdcbd861c326447caf30350006d",121957,3],
  ["data/quiz/L3/gsat-mock.json","c81fcb5c26d7a741287b57286788947caee87eb64c3187a73aedf30ee04298b2",108973,3],
  ["data/quiz/L3/lex.json","36c6a1a1faf941a8588584ba3e49f80e120e09990782065d56ed66b8247523be",547,3],
  ["data/quiz/L3/matching.json","94d68c909ad9f978247f0e7a870a94ae7db16e71df82788dc613e7212bc25e90",226,3],
  ["data/quiz/L3/polysemy.json","e619e0bc41e1f24c252b03a144ab2b08ad13b088a9785a4c7c344632afbd6507",120172,3],
  ["data/quiz/L3/preposition.json","a17ecb4312f3be745c39942135bb304fe277358a439ec518ee0a0fe5c003d7a9",19038,3],
  ["data/quiz/L3/rare-sense.json","c884becef2abe212dec39e8a78aa792b6a42a0a2f650612502731d9f18746e3f",54669,3],
  ["data/quiz/L4/cloze-choice.json","5f01d282b283b83faec4bb50f1e315da57d6ded36bd240b90083959332bae876",120274,4],
  ["data/quiz/L4/gsat-mock.json","0e9e6b9de5ef70506ab2df2ff03b4f85c2cadf8ce3d8c65d20a8abc3e38e9d9b",109605,4],
  ["data/quiz/L4/polysemy.json","c696015c8d1555f36e26ad4f3f0a6ccba2e73a3b438a48db3ac2ac8b05dd61dd",134540,4],
  ["data/quiz/L4/preposition.json","000271c2079da337d8cb1681bc13ca860fda559810965c6f4a6972bd472c0c59",18590,4],
  ["data/quiz/L4/rare-sense.json","18529e7d1708b7d8c56cff440d762ebd44fa99ef9d9013173de4e29862f9bb33",47824,4],
  ["data/quiz/L5/cloze-choice.json","344ad07a04698f4018ee5406e17226445a5876a3ac3213c7b0372b95732880f1",148406,5],
  ["data/quiz/L5/gsat-mock.json","a466112aaa9588bd251bd20f6f9c71956a5f9ad8a784d94d09005fe386e8dd90",112219,5],
  ["data/quiz/L5/lex.json","65afc6bd014ad118e1187340276bc894e0a90e83cc1fb1f38517fc8758fa012f",534,5],
  ["data/quiz/L5/matching.json","713f1eb6411252edc532e841ce046e2f1bc86484a698a4e2f78de6ededc8697e",226,5],
  ["data/quiz/L5/polysemy.json","7d97a5ab1ca243712e8304de9d14eb05477242f6447910f29c2d3a5b8fa63892",82155,5],
  ["data/quiz/L5/preposition.json","be4c0b006a4eb4deb78c92b4409d1505dc198e1448dc8b26fe296a8fd8ea9349",20014,5],
  ["data/quiz/L5/rare-sense.json","5e6b1363b78a03a854b7af0eabaafb68faa92b53832483c5a77bb254f6cbeb69",33675,5],
  ["data/quiz/L6/cloze-choice.json","b0aa9bc44e63f5a097cf0aeac7ec4f92bf54596a468023abfa393d30b4ac1e44",108980,6],
  ["data/quiz/L6/gsat-mock.json","fbd9c192105fde546d7c3e60cb21aa5083925ee40a72678873564c1d58bfa8b9",113476,6],
  ["data/quiz/L6/lex.json","63bbc190fc909d96e04dd0f2322949e77c5d822f6c52a70f404e6985288525ff",941,6],
  ["data/quiz/L6/matching.json","f6f3c75b1bae941792ef71c3f86256d401c15e665e55bbf67a438c7e34ab9fb9",236,6],
  ["data/quiz/L6/polysemy.json","fc92355502f5bcf4650a4288ce417742203ac3640640796dc9e2bf86b918345b",121570,6],
  ["data/quiz/L6/preposition.json","360509b73ae40b93dd0136dd60063313099b6a575d9f7e9272aa1c456966e07e",20029,6],
  ["data/quiz/L6/rare-sense.json","02f12d3e67c0a547aa7e6e3436e08b5c3c8b66f7fe8932d854460ed61d0c0e3f",28354,6],
];
/* ---- END GENERATED ---- */

const CACHE = `${PREFIX}${VERSION}-${BUILD}`;
const SCOPE = self.registration.scope;
const abs = p => new URL(p, SCOPE).href;
const ITEMS = new Map();
CORE.forEach(([p, h, n]) => ITEMS.set(abs(p), { p, h, n, core: true }));
EXTRA.forEach(([p, h, n, lv]) => ITEMS.set(abs(p), { p, h, n, lv: lv || 0, core: false }));
const SHELL = abs('index.html');
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json', csv: 'text/csv; charset=utf-8' };
const typeOf = p => TYPES[(p.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

async function sha256(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function wrap(buf, item, ct) {
  return new Response(buf, { status: 200, headers: { 'Content-Type': ct || typeOf(item.p), 'X-V6k-Hash': item.h, 'X-V6k-Version': VERSION } });
}
/* 從網路下載並驗證雜湊；通過才回傳可放入快取的 Response
   Phase 8.1：先用 cache:'no-cache'（向伺服器確認 ETag；檔案沒變時伺服器回 304，直接沿用瀏覽器剛載入網頁時已下載的內容），
   避免第一次開啟時每個檔案下載兩次；內容一樣要通過 SHA-256 驗證，不符時才改用 cache:'reload' 強制重新下載一次。 */
async function fetchOnce(item, mode) {
  const res = await fetch(abs(item.p), { cache: mode, credentials: 'same-origin' });
  if (!res.ok) throw new Error(`http-${res.status} ${item.p}`);
  const buf = await res.arrayBuffer();
  return { buf, ok: (await sha256(buf)) === item.h, ct: res.headers.get('Content-Type') };
}
async function fetchVerified(item) {
  let r = await fetchOnce(item, 'no-cache');
  if (!r.ok) r = await fetchOnce(item, 'reload');
  if (!r.ok) throw new Error(`hash-mismatch ${item.p}`);
  return wrap(r.buf, item, r.ct);
}
async function ownOldCaches() {
  const keys = await caches.keys();
  return keys.filter(k => k.startsWith(PREFIX) && k !== CACHE);
}
/* 舊快取中雜湊相同的檔案直接沿用，不重新下載 */
async function fromOld(olds, url, item) {
  for (const name of olds) {
    const c = await caches.open(name);
    const r = await c.match(url);
    if (r && r.headers.get('X-V6k-Hash') === item.h) return r;
  }
  return null;
}
async function hadBefore(olds, url) {
  for (const name of olds) { const c = await caches.open(name); if (await c.match(url)) return true; }
  return false;
}
async function pool(list, n, fn) {
  const out = []; let i = 0;
  const run = async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]).then(v => ({ ok: true, v }), err => ({ ok: false, err })); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, run));
  return out;
}

async function install() {
  const created = !(await caches.has(CACHE));
  const cache = await caches.open(CACHE);
  const olds = await ownOldCaches();
  const core = [...ITEMS.entries()].filter(([, it]) => it.core);
  const res = await pool(core, 6, async ([url, it]) => {
    const cur = await cache.match(url);
    if (cur && cur.headers.get('X-V6k-Hash') === it.h) return;
    const old = await fromOld(olds, url, it);
    await cache.put(url, old || await fetchVerified(it));
  });
  const bad = res.filter(r => !r.ok);
  if (bad.length) {
    /* 核心檔案不完整：刪除這個不完整的新快取並放棄安裝，舊版繼續運作 */
    if (created) await caches.delete(CACHE);
    throw new Error(`install-failed: ${bad.length} file(s): ${bad.slice(0, 3).map(b => b.err && b.err.message).join('; ')}`);
  }
  /* Phase 3：學生「已下載」的級別 (舊快取有級別標記) 必須完整更新：該級別全部新檔案 (含新版新增的檔案) 下載並驗證成功，
     才完成安裝；任何一個失敗就放棄這次安裝，繼續使用舊版完整的離線資料 (不會出現新舊版本混用或缺檔的級別)。 */
  const marked = await markedLevels(olds);
  const extra = [...ITEMS.entries()].filter(([, it]) => !it.core);
  const must = extra.filter(([, it]) => marked.has(it.lv));
  const resMust = await pool(must, 3, async ([url, it]) => {
    const cur = await cache.match(url);
    if (cur && cur.headers.get('X-V6k-Hash') === it.h) return;
    const old = await fromOld(olds, url, it);
    await cache.put(url, old || await fetchVerified(it));
  });
  const badMust = resMust.filter(r => !r.ok);
  if (badMust.length) {
    if (created) await caches.delete(CACHE);
    throw new Error(`install-failed: level update ${badMust.length} file(s): ${badMust.slice(0, 3).map(b => b.err && b.err.message).join('; ')}`);
  }
  for (const [lv, info] of marked) await setMark(cache, lv, info);
  /* 其他分級檔案(第一次使用時自動快取的)：之前已有的才更新；雜湊相同直接沿用；失敗不影響安裝 (之後需要時再從網路取得) */
  await pool(extra.filter(([, it]) => !marked.has(it.lv)), 3, async ([url, it]) => {
    if (await cache.match(url)) return;
    const old = await fromOld(olds, url, it);
    if (old) { await cache.put(url, old); return; }
    if (await hadBefore(olds, url)) await cache.put(url, await fetchVerified(it));
  });
}

/* ---- 已下載級別標記：快取中的 __v6k/level-N (只存在本站快取，不是網站檔案) ---- */
const markUrl = lv => abs(`__v6k/level-${lv}`);
async function setMark(cache, lv, info) {
  await cache.put(markUrl(lv), new Response(JSON.stringify({ level: lv, version: VERSION, build: BUILD, at: (info && info.at) || Date.now() }), { headers: { 'Content-Type': 'application/json' } }));
}
async function readMarks(cache) {
  const out = new Map();
  for (let lv = 1; lv <= 6; lv++) {
    const r = await cache.match(markUrl(lv));
    if (r) { try { out.set(lv, await r.json()); } catch (e) { out.set(lv, { level: lv }); } }
  }
  return out;
}
async function markedLevels(olds) {
  const out = new Map();
  for (const name of olds) { const m = await readMarks(await caches.open(name)); m.forEach((v, k) => { if (!out.has(k)) out.set(k, v); }); }
  const cur = await readMarks(await caches.open(CACHE));
  cur.forEach((v, k) => out.set(k, v));
  return out;
}
self.addEventListener('install', e => { e.waitUntil(install()); });

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const olds = await ownOldCaches();
    await Promise.all(olds.map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function serveShell(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(SHELL);
  if (hit) return hit;
  try { return await fetch(req); }
  catch (e) {
    return new Response('<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vocabulary 6000 Lab</title><body style="font-family:system-ui,sans-serif;padding:24px;line-height:1.7"><h1 style="font-size:20px">目前無法連線</h1><p>這台裝置還沒有完成離線下載。請連上網路後重新開啟；妳的學習紀錄仍保存在這台裝置的瀏覽器中。</p><p><button onclick="location.reload()">重新載入</button></p></body>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}
async function serveAsset(e, url, item) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit;
  let res;
  try { res = await fetch(e.request); }
  catch (err) { return new Response('', { status: 503, statusText: 'offline' }); }
  if (res.ok) {
    /* 驗證後才放入快取（題庫第一次使用時自動下載，之後可離線使用） */
    const copy = res.clone();
    e.waitUntil(copy.arrayBuffer().then(async buf => {
      if (await sha256(buf) === item.h) await cache.put(url, wrap(buf, item, copy.headers.get('Content-Type')));
    }).catch(() => {}));
  }
  return res;
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return;
  const key = u.origin + u.pathname;
  if (!key.startsWith(SCOPE)) return;
  if (req.mode === 'navigate') {
    if (key === SCOPE || key === SHELL) e.respondWith(serveShell(req));
    return;
  }
  const item = ITEMS.get(key);
  if (!item) return;  // 不在清單中的檔案（測試、文件、開發檔案）一律直接走網路，不快取
  e.respondWith(serveAsset(e, key, item));
});

async function status() {
  const cache = await caches.open(CACHE);
  const marks = await readMarks(cache);
  const out = { version: VERSION, build: BUILD, cache: CACHE, core: { total: 0, cached: 0, bytes: 0 }, extra: { total: 0, cached: 0, bytes: 0, items: [] }, missing: [],
    levels: Object.fromEntries([...marks].map(([k, v]) => [k, v])) };
  for (const [url, it] of ITEMS) {
    const g = it.core ? out.core : out.extra;
    g.total++;
    const has = !!(await cache.match(url));
    if (has) { g.cached++; g.bytes += it.n; } else if (it.core) out.missing.push(it.p);
    if (!it.core) g.items.push({ p: it.p, n: it.n, lv: it.lv, cached: has });
  }
  out.ready = out.core.total > 0 && out.core.cached === out.core.total;
  return out;
}
/* 依級別下載：逐檔驗證 SHA-256 後才放入快取；progress 回報進度；可取消 (已下載且驗證過的檔案保留，可之後繼續)。
   全部完成才寫入級別標記 (之後的版本更新會完整更新這個級別)。 */
const cancelled = new Set();
async function cacheExtra(only, level, progress) {
  const cache = await caches.open(CACHE);
  const list = [...ITEMS.entries()].filter(([, it]) => !it.core && (!only || only.includes(it.p)) && (!level || it.lv === level));
  const total = list.length, totalBytes = list.reduce((n, [, it]) => n + it.n, 0);
  let done = 0, bytes = 0, quota = false;
  cancelled.delete(level || 0);
  const res = await pool(list, 3, async ([url, it]) => {
    if (cancelled.has(level || 0)) throw new Error('cancelled');
    if (!(await cache.match(url))) {
      try { await cache.put(url, await fetchVerified(it)); }
      catch (err) { if (err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''))) quota = true; throw err; }
    }
    done++; bytes += it.n;
    if (progress) progress({ done, total, bytes, totalBytes });
  });
  const failed = res.filter(r => !r.ok).length;
  const wasCancelled = cancelled.has(level || 0);
  cancelled.delete(level || 0);
  if (!failed && level) await setMark(cache, level, null);
  return { ok: !failed, failed, cancelled: wasCancelled, quota, done, total, bytes, totalBytes };
}
/* 只移除本站目前快取中指定級別的分級檔案及標記；核心檔案、其他級別、其他網站的快取一律不動 */
async function uncacheLevel(level) {
  const cache = await caches.open(CACHE);
  let removed = 0;
  for (const [url, it] of ITEMS) if (!it.core && it.lv === level && await cache.delete(url)) removed++;
  await cache.delete(markUrl(level));
  return { ok: true, removed };
}
async function repair() {
  const cache = await caches.open(CACHE);
  const res = await pool([...ITEMS.entries()].filter(([, it]) => it.core), 6, async ([url, it]) => {
    const r = await cache.match(url);
    if (r) { const buf = await r.clone().arrayBuffer(); if (await sha256(buf) === it.h) return; }
    await cache.put(url, await fetchVerified(it));
  });
  return { ok: res.every(r => r.ok), failed: res.filter(r => !r.ok).length };
}
self.addEventListener('message', e => {
  const d = e.data || {};
  const port = e.ports && e.ports[0];
  const reply = msg => { if (port) port.postMessage(msg); };
  const fail = err => reply({ ok: false, error: String(err && err.message || err) });
  if (d.type === 'SKIP_WAITING') { self.skipWaiting(); return; }
  if (d.type === 'STATUS') e.waitUntil(status().then(reply, fail));
  else if (d.type === 'CACHE_EXTRA') e.waitUntil(cacheExtra(Array.isArray(d.only) ? d.only : null, Number(d.level) || 0, d.progress ? p => reply({ progress: true, ...p }) : null).then(reply, fail));
  else if (d.type === 'CANCEL_EXTRA') { cancelled.add(Number(d.level) || 0); reply({ ok: true }); }
  else if (d.type === 'UNCACHE_LEVEL') e.waitUntil(uncacheLevel(Number(d.level) || 0).then(reply, fail));
  else if (d.type === 'REPAIR') e.waitUntil(repair().then(reply, fail));
});
