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
const VERSION = '0.2.0';
const BUILD = 'ec1bc3fd4ba4';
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
  ["data/changelog.json","ad2fc11ba944ad7acdfadd37bc46f82f4381275e720696b1e7b4a164ddd21596",1808],
  ["data/levels/L1/summary.json","ebd10e832e5398777634f7ba37618c73f3a79926e39c1fa6ebf08741d4d98b76",32378],
  ["data/levels/L2/summary.json","2e4fb47ac019f3d0224bf283cb29df2970af86d19ec8a29d583b17d949c57282",42131],
  ["data/levels/L3/summary.json","9b7c6ea1d98f2870f1af94029063655680edc49aa3a7d660c492945d30b80d2c",30619],
  ["data/levels/L4/summary.json","61157ba18c114d82075c32683d9a954a33dd352c48f719266f9884fb13efdcf9",24493],
  ["data/levels/L5/summary.json","f2850e29f79cbd7d056f6cdb1f9afb53675e412e0a1cc25344f5f5599a714b10",25712],
  ["data/levels/L6/summary.json","46d6abaf4d7b7679525eb2d95c4953b420a885b057d551a26f89328cb86a91a7",21837],
  ["data/manifest.json","760f88f21ea54acdbabaa2c4df769999bcd6add502290ee818825abb008c6d4b",13671],
  ["data/official.json","063cb9d41a77f6074f335feadf28205fcce37402885ea0bbfa56da8dbb161868",342806],
  ["data/quiz/index.json","7c2418666b164799c3089cdf59ce84de35e237507d230af27f6f219906b7023f",7921],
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
  ["js/app.js","b1da6f33b06206320bb9cf2f58c3885442c2478521057372fcb4e28ba9463f94",16603],
  ["js/backup.js","4971a87a69ffaf7938f2c9f97b7bd1d7199fc198bf196fe59e916eab7f4101e9",31380],
  ["js/data.js","3db90f64a6b407c20536ed93d93b2141d14ddced69db94797cf619673d37fcab",14239],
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
  ["js/pwa.js","ab59f353e799a781156c7c8aaf1b164013ef2fb5a5d40827d1733f491ca420e3",17353],
  ["js/quiz/answer.js","19f02eb910c175ae56e5a4d15da5a64192e00af840b70749348839f7a5029b2b",10987],
  ["js/quiz/bank.js","5877946a88d2f47f2a7584013a6636f850b11bde5065e52339473fe2df2ac90e",9226],
  ["js/quiz/builder.js","eca0eb15a4aad6e04cf8fb04102f5447165da6206eb7a14f261947ee33926655",22752],
  ["js/quiz/generate.js","b22c73b8f70af732c4d005ec6b9d604c5b276c73250e711f02a1de273e2be156",41210],
  ["js/quiz/inflect.js","13ee4a750cba7ca03e0cf068f8ecc5b891bcb926d62fb0c2bb47d5a7286e2e56",9099],
  ["js/quiz/lang.js","b9fd1e38053e574d601fde55d7f1377c63efd8c244e39c5152e528cee8cb9934",10144],
  ["js/quiz/notebook.js","c3ef7d5357f838c64f6695b81d682b8e0c0b7458bb9de4931684f697e6e4bf0f",10036],
  ["js/quiz/qsettings.js","fb6c2acca6cd15c3d1875c3b6a6eec17aea04e1a017c4afaa01502c8ff0ddb0a",3465],
  ["js/quiz/qstore.js","fb4584fd13b2fe5d5e880412bd64232adb85888da4d602d706328d57f5d2eb06",24471],
  ["js/quiz/qview.js","efcbccb8bdca352aab6989c5961cd46342577b300e8705bd9f4092d5a3f2da5d",6264],
  ["js/quiz/render.js","3631d9dfa23313c3ffbcbeed1f6cf3694d556ed597cafceb8da26b3ff0439dbc",12615],
  ["js/quiz/results.js","50cb4184b1e6c34fe7390b79cdfedfd693d16eb24eb6476e4889e6a672ab930e",16871],
  ["js/quiz/runner.js","c939d823067f2d988ac77541b2de58d0f0340112726b2c17a760a7e079e80e44",31661],
  ["js/quiz/scoring.js","50c2fe05a0224d7539b3b0e332fb31af30cea362eed9ae1ef21837d67c1c5fb6",7682],
  ["js/quiz/teacher.js","dd5b12d1e8f28b644120681d945cb462218d250947a5d217a5275b41dac46643",27157],
  ["js/quiz/types.js","3cf1606bead135769985ec26ea779db10ee10d34ad20cdcbb7b9838481f6c2ae",7706],
  ["js/quiz/validate.js","b43e40e7645b7d94dd66789e2e6f1f37efe2714bfd51587d10769745fc12c906",10615],
  ["js/reviewlog.js","5ecf39c2933949a7b6f35814e2fbdc7b1e05ef5f18e16fe3e32a0434614a90a8",8085],
  ["js/search.js","94dc3e248f5857eab8202b778e6656947437da7b9ff9186d9f19cc3514322103",11027],
  ["js/settings.js","8b689b70f2d74446c4aa3e175000d13842b5f3f1b697a5bfaa9164a8dd337c4a",6543],
  ["js/site.js","4b78d4b6a25f2a032d37d0a130255136f047c822640cfb879133e778dc07303e",3175],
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
  ["js/views/quiz.js","7c3a389b315d93716b59963e2b4e84c1f084550cdf5c154543bd3c6ed6192b60",57699],
  ["js/views/review.js","b21f4f0bcf6b828f612b7617eb0d28dc31cabd3b81f807130894e5f826c5e351",108101],
  ["js/views/settings.js","5fbdaa035083234fd01a992e7a071f6accc2d3ef7afeb3574d2035f84c18500c",55067],
  ["js/views/tools.js","86c1d40ec4b9ed8c6751d49ee6736cc258780691fc8e9ec004224d47a3c16434",41870],
  ["js/voice.js","332be068b9fb341d54979aa8020999167f225fe8026ff5e4746b90dc7ef5b0d0",2640],
  ["manifest.webmanifest","2321abf555cb965bd70b59a6fea7e20501a2c6ff9f10ad39a4b5c160a035a941",1051],
  ["vendor/ts-fsrs-5.4.2/index.mjs","ad4a4b3b7e259fcbf02764454c8f9db4ea3bf5aae2f473198129ecb7728f1a19",61245],
];
const EXTRA = [
  ["data/levels/L1/detail-01.json","345c324a2aec605c83159955fc58d91b31fae8ab56ee76a3955e4ef36f6e2672",32898,1],
  ["data/levels/L1/detail-02.json","ff717022935bd06f04a3c540af8beb894888b664dfca6d24d622268fa361843a",15665,1],
  ["data/levels/L1/detail-05.json","1d3ebdf7eb8b3cde14b5a07de38d57af6444e0a6bfa725ef94db0c63df231cab",6337,1],
  ["data/levels/L1/detail-09.json","9b9de79d3e2190893f487344fce4369eb46b6652f90caedc5f4f087698f4acb8",3499,1],
  ["data/levels/L2/detail-01.json","5701f2add80fcaad3c7055df61b7ad32c4448871b2e37c16912d24c35d7f33c7",55641,2],
  ["data/levels/L2/detail-02.json","7fc6b5a431043f21d68e108b25d2782c70e5ba306981d09457a0998d9a7420b1",21964,2],
  ["data/levels/L2/detail-06.json","3f39b8db7e3f11c58297adda7f1716f45c89de36123e8efdda17b224ecb7f364",3797,2],
  ["data/levels/L2/detail-09.json","1b5d19c4ddd4190c133005571023bfccd9093b9826dd206374b9ce10ff518036",6254,2],
  ["data/levels/L3/detail-01.json","6945cdfaa18895ab58a15c3c3c6441113daa3ad6cec01eff5a08835c6f713d91",42934,3],
  ["data/levels/L3/detail-02.json","b882ea35255d2e66180bfde014157974abd0de45509a0c2d242709e3f92d6d5d",28501,3],
  ["data/levels/L4/detail-01.json","4e4e0829fb4139ce92cd41f3234e7c34a3255dee8a704026ac502254a6293cfd",37026,4],
  ["data/levels/L4/detail-03.json","a7fa67688acb1c98aac1019134a8f84986ff2107eff9b2332b756c713220f655",2857,4],
  ["data/levels/L4/detail-06.json","b6fb48585c6d2bcd6d5d2ec8af9fa86b3e8d3fc6e4538dda49a8ab1c514f654c",3723,4],
  ["data/levels/L4/detail-09.json","0b72022c23710cc0159d720b8a4d5f6b0bde9ef518d0f0efec71fb6e8d560f67",4730,4],
  ["data/levels/L5/detail-01.json","dc3688dda44b889f81af1e9b63cbedb7b398d401eda5118de04bf56d591e6e82",40360,5],
  ["data/levels/L5/detail-03.json","89bb9f2c1e002f32a4f3e3c22cdfb93bf19ef250706fc762db1aa8519c576a52",2629,5],
  ["data/levels/L5/detail-06.json","ccee3fb5e0b8f322ba490855c33cef6b7c771ee09c0df62ead51ecb31e5b465d",2682,5],
  ["data/levels/L5/detail-07.json","de166644e29cfcd28cf30a6ff5dcf700748e61d6d8e3e1f779700082fbd2bbe8",3704,5],
  ["data/levels/L6/detail-01.json","1bbb582deee5088c971a4a2649c329f12ff1dbb9c6e852d9b0e0e019774083db",32349,6],
  ["data/levels/L6/detail-02.json","c18ab834da5eb25ed145c418eb76cd90c72dd83e0db77a40154aaccd4f39a114",1788,6],
  ["data/levels/L6/detail-08.json","77415a3e7489054d3ac82b3e27b7c542e92f494dce14dc4e4888d101bc703ddb",4887,6],
  ["data/levels/L6/detail-10.json","2200978b468e950af6f35cc1d1c9aafe32b0f73b43f1d8a14d3ab2c42e9c4aa3",2884,6],
  ["data/quiz/L1/cloze-choice.json","f459765531823529aa2f485ad70c260de46ac8c71cc343c363455826ef1f1bc6",17973,1],
  ["data/quiz/L1/gsat-mock.json","88fed0aae9a25fb1b3e84c44188528c446a102816e31b76e282b47e155a1d4de",10393,1],
  ["data/quiz/L1/polysemy.json","b5f7f5e444eb60fec9a0e48b8ae9cca124f3952327248bbdf002009ca84a678e",20226,1],
  ["data/quiz/L1/preposition.json","e98e7afe24b8dae6b282344c7842380c89de3ca6216443421fc9684e98570760",9884,1],
  ["data/quiz/L1/rare-sense.json","e85f6fac1ddea0c2464ee84698a06f021f55ce6c8559456d209776f24fa22ac2",15892,1],
  ["data/quiz/L2/cloze-choice.json","bec616f6af0c8a6a83026d4fcf49df161f0fb06a7b202f2b7db87e0a59524bc8",19569,2],
  ["data/quiz/L2/gsat-mock.json","0709fa1fb5a95065076d39ca7f2087ef499e51a1679245da1b07e1c89758c4cc",10076,2],
  ["data/quiz/L2/polysemy.json","4a8be5484fc7ac5a6551d6187fabd0e5dbb1191bd6ed55670336f264e4bf0093",23717,2],
  ["data/quiz/L2/preposition.json","280b94fb01daeeb389431e28018c06c72fb18c49c5db55cb76ce7e0a20f101b4",10137,2],
  ["data/quiz/L2/rare-sense.json","947078a01bb2ce2a46c897bbebcf9400000ce15c1f024262f637ce5f11b4088a",16860,2],
  ["data/quiz/L3/cloze-choice.json","381709fbb5329a9135dff3e770886a454d1cfc3b1895a07f11b0a7b30b990afc",21510,3],
  ["data/quiz/L3/gsat-mock.json","df7eb55f96a7e1f76704ee7f78e49c29dc67e1df6f4ddd386846dc8dc1f5f35f",10534,3],
  ["data/quiz/L3/matching.json","c26ef424c76d6d0dff79482dd10902719062656ab214de6aa2e2b3a31b8220e2",1827,3],
  ["data/quiz/L3/polysemy.json","105cdc80779faa70c0ab63d2cb35b812fd3062b702c600806bb2428581740693",16122,3],
  ["data/quiz/L3/preposition.json","2549ce0a3d4c134bbb72eae433c53a1129de9144efafb3d305f929b045bf2667",8547,3],
  ["data/quiz/L3/rare-sense.json","9a4b95e52e04ab167613a4df4d5530b577a22c222b23afca06ff26a62384e14d",8074,3],
  ["data/quiz/L4/cloze-choice.json","b8c34e963ca32fb6d53890ac2a9ec41a2eb8443cfe2b5a790a011b44c9040aa5",20838,4],
  ["data/quiz/L4/gsat-mock.json","f7d2bb0ea3291ea6ad374fd0fcfc885522978b3df697e4c4b7902cbf9dc5cd25",11365,4],
  ["data/quiz/L4/polysemy.json","658fa97edea3e73ca1f183e75f4c6a4afcffbd06c97f9bd31cc0a4accccb4a9d",8025,4],
  ["data/quiz/L4/preposition.json","df55a5705ddebb57be6aaae8a63f80123e35208c476fa31f302afc39d8e07b21",8666,4],
  ["data/quiz/L4/rare-sense.json","357753c52299120001db117cadd64e3e56e8109dd2c1f6793b2d965ea49fe94b",5487,4],
  ["data/quiz/L5/cloze-choice.json","3a94ff3d4e3bada04a1137e2e72ca9f13e49e1641854905e38ec5d7822216bf5",21581,5],
  ["data/quiz/L5/gsat-mock.json","0d1054f0f81e6e3b7b90ef52500db22bdac598b34edeab516d19dd6190a44ecd",10491,5],
  ["data/quiz/L5/matching.json","35f11c617b1c5a9a4345291aeaa7eed79443f0af3f831c77713822db019e7c63",1776,5],
  ["data/quiz/L5/polysemy.json","a2c49c00cbc51ded0bb9586e9a7e3bc4dd6e22edf9c6dbc9d74de78670aba4d8",5921,5],
  ["data/quiz/L5/preposition.json","2ea939d802f964ef0c63c47aa08e114d039c980a7aa759fdcf817cd1910f258b",6924,5],
  ["data/quiz/L5/rare-sense.json","9892acdf078dae3383fdcbbd465521ebcf9350d02b7c1c1980c6702081e50098",3072,5],
  ["data/quiz/L6/cloze-choice.json","f403aa96f095d775a5198670d996b09c3eafb104986b08eedad6daf528d30f1f",22984,6],
  ["data/quiz/L6/gsat-mock.json","0a277969316bd998d1ac871d1cba8535fd6b3266fe5406d0912721179e0c6fa0",11757,6],
  ["data/quiz/L6/matching.json","12bd17c787a539757eda875fa1c887e4ed67236cd76f7299eab48058c2c79eae",3361,6],
  ["data/quiz/L6/polysemy.json","073e262d650252b306f3e3ae8f92d8b22d4a19b344d622564fea3537d637f7e4",3101,6],
  ["data/quiz/L6/preposition.json","7ab5afb11636b057d0559b17211cf4187d0d72e4e1a35e5111f09bd16ad0177d",9073,6],
  ["data/quiz/L6/rare-sense.json","7224b5125ae7f12a7705999e814679f86fb1966c76b537b41d7f1f4f34361c84",3050,6],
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
  /* 分級檔案(選用)：之前已下載過的檔案才更新；雜湊相同直接沿用 */
  const extra = [...ITEMS.entries()].filter(([, it]) => !it.core);
  await pool(extra, 3, async ([url, it]) => {
    if (await cache.match(url)) return;
    const old = await fromOld(olds, url, it);
    if (old) { await cache.put(url, old); return; }
    if (await hadBefore(olds, url)) await cache.put(url, await fetchVerified(it));
  });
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
  const out = { version: VERSION, build: BUILD, cache: CACHE, core: { total: 0, cached: 0, bytes: 0 }, extra: { total: 0, cached: 0, bytes: 0, items: [] }, missing: [] };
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
async function cacheExtra(only, level) {
  const cache = await caches.open(CACHE);
  const list = [...ITEMS.entries()].filter(([, it]) => !it.core && (!only || only.includes(it.p)) && (!level || it.lv === level));
  const res = await pool(list, 3, async ([url, it]) => { if (!(await cache.match(url))) await cache.put(url, await fetchVerified(it)); });
  return { ok: res.every(r => r.ok), failed: res.filter(r => !r.ok).length };
}
/* 只移除本站目前快取中指定級別的分級檔案；核心檔案、其他級別、其他網站的快取一律不動 */
async function uncacheLevel(level) {
  const cache = await caches.open(CACHE);
  let removed = 0;
  for (const [url, it] of ITEMS) if (!it.core && it.lv === level && await cache.delete(url)) removed++;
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
  else if (d.type === 'CACHE_EXTRA') e.waitUntil(cacheExtra(Array.isArray(d.only) ? d.only : null, Number(d.level) || 0).then(reply, fail));
  else if (d.type === 'UNCACHE_LEVEL') e.waitUntil(uncacheLevel(Number(d.level) || 0).then(reply, fail));
  else if (d.type === 'REPAIR') e.waitUntil(repair().then(reply, fail));
});
