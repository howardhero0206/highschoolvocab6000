/* ==========================================================================
   Vocabulary 6000 Lab — Service Worker
   - 作用範圍只限 /highschoolvocab6000/(註冊時 scope './')；不會影響同網域的 GSAT Vocabulary Lab 或其他網站。
   - 快取名稱一律以 vocab6000-lab- 開頭並含版本與組建編號；清理時只刪除本站自己的舊快取，
     絕不刪除 IndexedDB、localStorage 或其他網站的快取(不使用 caches.keys() 後全部刪除)。
   - 檔案清單與 SHA-256 由 tools/build_offline.mjs 產生(下方 GENERATED 區塊)，安裝時逐一驗證，
     任何核心檔案驗證失敗就放棄這次安裝、繼續使用目前版本。
   - 核心檔案：網站程式、官方詞條清單、manifest、題庫索引及引用表、已核准級別的摘要與例句 (text.json)。
     分級檔案(各級詳細教材與題庫，EXTRA 第 4 欄為級別)：第一次使用時自動快取，或在「離線與 App」依級別下載／移除。
   - 新版安裝完成後會等待(waiting)，直到學生按「立即更新」才啟用；不會在練習中強制重新整理。
     等待期間舊版仍在使用，這段時間才下載的分級檔案在啟用時一併搬到新版快取 (carryOver)，更新後不會遺失。
   ========================================================================== */
'use strict';

const PREFIX = 'vocab6000-lab-';
/* ---- BEGIN GENERATED(node tools/build_offline.mjs；請勿手動修改) ---- */
const VERSION = '0.19.0';
const BUILD = '92fba3baec51';
const CORE = [
  ["assets/favicon.svg","b71a19e23851190ad7066a8132ec488f1912533352ccc3e87fb86e4e59cdfaf0",190],
  ["assets/icons/apple-touch-icon-180.png","a745aaee9d3aa77761cb4c12fbe9fcceb143984517ed485d3ce28c41cae7ed85",3060],
  ["assets/icons/icon-192.png","bd8093482eecdb649deaab21871a7ce126a67267b379c890e8bbb50cb1945201",5857],
  ["assets/icons/icon-512.png","fa1b74b37db183e6eb4151bd56ce0cefd46ad3509ffd045e9befac39bda0d807",19985],
  ["assets/icons/maskable-192.png","1f5318c050a6dd181aa5bb83a39065ae413ca4d8ac30ca68fd9981b9e1b34907",3045],
  ["assets/icons/maskable-512.png","09d60e422ae60cf42e64351eaa960bc8b49e64e03c5b7f6f75bda771d05f4640",10982],
  ["css/analytics.css","357697c411c376454444205b8d04f184bbf5b5f910cc87d05ad12daae75f7f8c",28603],
  ["css/app.css","89e8b748dbadc3ba1ce854218633baf62fcab8cd775f16cf1e1795a606b2aeaf",73618],
  ["css/flashcards.css","5b6ba4c42ce6d8f44615bbb616778a97a22ee724f07a9511cd6f2d5dec105615",32010],
  ["css/mine.css","b82ecb2f93a22712166aee015eb29c4eb9892e11a1cc3de80765ec2a74b781d7",19175],
  ["css/planner.css","77a8b9b332cf52d0405ec450fcbf4c26d25ba069e2820df61cca6e19951844e2",27554],
  ["css/quiz.css","d14aa36ac605205bf15cd6c4728582921d73d8d7065a0ce2e03726bf0f93db1c",52475],
  ["css/review.css","d15d2c80166b55c18e4b979ad32bb3dba2190984648e105c726cb132c7ce1f6c",23188],
  ["css/tools.css","a4fb5ccb1165edf7c9fc121c96dedea28bd46765b8b7f6a1b1625d46285552db",18478],
  ["data/changelog.json","10e1bbaf91728d6cb1d8c48c35439c87c838da26ccd4d3101609e71fd1d83d6f",28389],
  ["data/gsat/crosswalk.json","10f998c3cd72a7e14aad8ba73bdbce58dba949ed1c1152983bad746a390b9843",53507],
  ["data/hints.json","0bc6d0936a6128fb597d7fe5088de3dfab8391fb9c9c8e024204f0c1099528c8",64708],
  ["data/levels/L1/summary.json","ba151b0c3d47488fb2fe727535f97acdb393ca0f5d1c673cc0efc6c8b12a4216",221518],
  ["data/levels/L1/text.json","402f4d5e8d6490bbfe16e5eaabca2dc29a00c670b9769d966bfe6b8009b692cb",383245],
  ["data/levels/L2/summary.json","92bd9506da4972abb8f32cb8e9e0a9bb09677736377de18208802157a95c7318",211387],
  ["data/levels/L2/text.json","59aafb7dd020835cf9fb3f654f0bac16ceabaacb48155f16a46c3e666ac75dcc",394845],
  ["data/levels/L3/summary.json","0f0edf9efcddb51a5b34df71ebaaa8cf20ae96bd973b6143b9f5acebd0c644d1",197165],
  ["data/levels/L3/text.json","49ae38ad6f12d0aaebf76970a5aef67c2c5e9a42b38c8c13eed776c8826f67bb",419239],
  ["data/levels/L4/summary.json","67d6e5c1ee961e50062327c78daeecb723346978589ca60cf5a5a331dfbad534",200528],
  ["data/levels/L4/text.json","a07be2bd42ed6e53577046cb19b7a0398ff6b4b8f6c0a418a4848254f7b56126",458092],
  ["data/levels/L5/summary.json","f776a234d03503393edd9536e69be45579512c1841e3a0c366bb4bec594300c4",199359],
  ["data/levels/L5/text.json","6e8fc600e9739982a2fa494d2ade498a8d78de508d5624856e7335d7041c11ac",531955],
  ["data/levels/L6/summary.json","cd1f23d82aa619554590456bc53852f48e9f2eaf9472886758017f462d1ce230",196214],
  ["data/levels/L6/text.json","cddb66642844f2564d3f1b298f7eb80da02b2c98d32bde39ad09429481220a17",524218],
  ["data/manifest.json","590192731aa96c86d8c530fed3881f14db98aff8bc1d52358a7afff3fd2a812c",33349],
  ["data/official.json","063cb9d41a77f6074f335feadf28205fcce37402885ea0bbfa56da8dbb161868",342806],
  ["data/quiz/L1/lex.json","11fcd2e09a6f095cfccfecd00d3b3255f08ce6dc3a600db6d0eff7daccca949f",1241],
  ["data/quiz/L2/lex.json","6b892efae736e66f57bc97214f7657685dd61e4fa5eccbe2db03a4af61167049",104],
  ["data/quiz/L3/lex.json","8a7ecf496e109de4cfc0a8f108918a6c6ef5ec3a99922b8fec69d81c2f2cf831",920],
  ["data/quiz/L4/lex.json","7dd29314404b7dc64713f830a3de46542a2ecf1f5702f72ae8e3cc11cc7aca4f",2062],
  ["data/quiz/L5/lex.json","63812300cb1dea52bc33c6a54ec053330d929ed03ddc96606bb0e856b93d0608",939],
  ["data/quiz/L6/lex.json","a299fb42a8d6cfd1abf0c59bc237602b24346989d42cc241cbeab1938cd7d2c8",1356],
  ["data/quiz/index.json","184e92e1369e81e4dda1c0e8d2e096775d95faf170ca25b4f3178d6ffa9f9ece",1161930],
  ["index.html","a3738d0d157bec94bbf1364d3d3948138b5351852baa6b9ec895a2709eff8f05",14597],
  ["js/analytics/adapter53.js","b04f70611d3c3b1efaf312dbdcbc5fac14626da930266a6178bb953e48f190dc",21514],
  ["js/analytics/advice.js","0ed6c7d2055aa6aba5ce64860dcb18656f15a44f4d0a4aec670e5cc4a9590007",7254],
  ["js/analytics/astore.js","2248037dc7c911b12bb3bc5412525e0ea2c07ee53048e542cd6a5ab9c3d4a6ef",13160],
  ["js/analytics/charts.js","1c05c52f6235c9994eddbfa5bc2213de5bd8f20943281e369bb0039514baa847",15788],
  ["js/analytics/diagnose.js","8233d4ff7034023d40a61c5e3e70c2015006066cad9d46d0d7dd24879007034e",11611],
  ["js/analytics/diagnose53.js","565028c16c08de0ae6dea7ba51d84aedcbdcef5fc6bcf7728d6a38e854e29efa",18944],
  ["js/analytics/engine.js","b484e50fb2b4bf707a5018e222b24f9006df90e0c6a18d29236cac39164210f6",6631],
  ["js/analytics/entry53.js","3f84f18eccaa968c282b2190661dd48c7658730bfcd5df55e1e807cd8b2021a5",7501],
  ["js/analytics/facts.js","35dab752b2fd74370571e165cada57be36df75237d6a2c3be9b81ac55e1d2114",11562],
  ["js/analytics/live53.js","6d052ecbd9c4dbe20d95fb921725e9e67191663264f5a8aff4d625732726b2e9",11251],
  ["js/analytics/metrics.js","ae645cf5cb36a08aa37a2460f3f7da7444f5ad4390bbdb010e166030c7ed938a",26996],
  ["js/analytics/range.js","a3d2d625f185a06a5e4ab236c169704969dbff4b696d4caf37a3d30417520ca8",5123],
  ["js/analytics/reconcile53.js","9e8f1fa529c510aa930f6d6819518f3c035ea07277504d2d7520ef2533f18d67",10210],
  ["js/analytics/report.js","e46742a80bd17eaef915f819cc038a20eb2b9838e7cbff2cd5680d80f4a5ea6f",11686],
  ["js/analytics/stats53.js","69fb474a0883d119e00c267ad0970d362458b6207066c09f2df8502cb4505c9b",9632],
  ["js/analytics/summary.js","7c0b56fb54d968d33f593f4f323e6e31e64bc05fc5a94a047dcce12aa54d3c07",3375],
  ["js/app.js","3884ac9b75a9133032c117b18b835a1e3309f668c52ced4dc5cb9420d91afedd",21445],
  ["js/backup.js","4971a87a69ffaf7938f2c9f97b7bd1d7199fc198bf196fe59e916eab7f4101e9",31380],
  ["js/data.js","aef8bb2e6f5579352bc3c99d56c95055eb6acda75ef65d7444522382a10b7fa0",26063],
  ["js/datafetch.js","f4b59876e1f8b85e9c24b64eb60d60d155ca78b0830752df4beda3586ccd8cba",5489],
  ["js/favstar.js","33b0c96fde7d3c9d60981c0a78c9ce8cf8230665f7c7073a377a2a7f0c1d5fca",11154],
  ["js/flashcards/cloze.js","28316c59d5ccbe652df692e763cf0b86abcead821a353079e953b22316962e40",14042],
  ["js/flashcards/deck.js","d93c6b7f5cdb1ee0ba3063a313d5e6c89fba4e8ad7aae4617b0873feab39d93d",12354],
  ["js/flashcards/fcsettings.js","db490e9beeac97a23e75eb9c4f27c8d07add896182bc49d970a2dd898e7f5a38",5344],
  ["js/flashcards/gesture.js","a61bd869c4252a4ffbed3bc942bf22bebcce5cf178f990556b6a2eacca65151c",4561],
  ["js/flashcards/render.js","1e26410b7776d1c03cf0efbf5132ccaf03477619a0fad587fbe52267332e3c9b",15611],
  ["js/flashcards/session.js","d7ff0aab49de315d43a7514a1f23e0dd7a942342818eab4e6c153786a18f7d82",6151],
  ["js/flashcards/speech.js","91390ba0d8467cd808c679e27cf95e2f61af1d778905ad7ebbf9c1f9dd195b15",5771],
  ["js/gsatx.js","95a54f20f5beef0a430708092acbf7b848750893a4c7a848a06794413f4e103e",1398],
  ["js/guide.js","263abab5c90bc8d4f064d91bb2851f741eaa84acda21bca2a89858b7d17ca9f9",6049],
  ["js/hints.js","6a01c99cb66bb676850faf1509541b4fa93e695ac9f18240943db878752b04c4",2844],
  ["js/ids.js","6145b56706838c6c1e86f87beca779949ef73f871916403683125c5357f25177",4128],
  ["js/lemma.js","be34e1478ab9a16aaf520a9d7dd79d0d61abaa532f900602921bbdc510f0cbca",14108],
  ["js/levels.js","4d1a1e55d561ad7331b5adcaa0ab8792a0b29c9a2714d5f21e1808935247b102",766],
  ["js/mine/launch.js","5ce8920ea0eb0c7137e597cec9079ce02c91a669e6155f6abae7499fabb411cd",3957],
  ["js/mine/model.js","1e721aa56a72a797ce63520e2a13da60eaa82f675ebb0bfda57a9a97366de83b",13650],
  ["js/mine/mstore.js","d02fa38f024de0acb1b03a95e0f5fa9f9695482f88b2a30f7e58f1f2d7c68c5f",19990],
  ["js/mine/organize.js","dd8e70dc0d30cc6b5acd971ff004caac8bd8f651606816e219634bba5f61a5ec",15864],
  ["js/mine/smart.js","3f60653feeec1f95e0bb63851fb655713a80565bc556377ff5f8e2e2e0cf31b7",7114],
  ["js/namespace.js","052854ce911cd04443a5a18b56e39790911b07b8eb44b6524284760196e76d12",2785],
  ["js/nav.js","3140694179757b3dd434681e1367e910ffaa0304433f23651377e752bc7197b9",5167],
  ["js/planner/activity.js","6908544e26989ed055d94c8f1f4d3a653d0124f39e6a8a059ecec4dc9c0f67f1",6371],
  ["js/planner/calc.js","14ea5303da8d7a96a9775fae543bcbd504765b253b61155b9392ea3b865dcb41",33638],
  ["js/planner/engine.js","20b66c99a6056a537fe75a92e6626fc18b0a7f6fd671ed9497c021d2bf30e0e4",19379],
  ["js/planner/exam.js","e28db44f88660afd43fad424058bef07f34ff1c6a8f6a0009778c0c469becfff",1723],
  ["js/planner/handoff.js","ad4c7363fadb7e0d4e58155e5c3014ebf0b9a89ea8f8dcc5564088f202fe82f6",1385],
  ["js/planner/insights.js","664fa87129807fc2dd43c871da4f9e516665e8aea7301e989a0d2b4885228442",12103],
  ["js/planner/launch.js","fb688f5f553c088dbd1064e93bc007307e5b2f2575427e722ebb204033f29f3e",4014],
  ["js/planner/model.js","36b33eeb1086c7fb7e9fcccc6f3b41b8fa670ea337a1e6915f89acf34ee76435",22389],
  ["js/planner/priority55.js","1090f37c56444033bbfd0031dbddf13c57e0bf8c956abe88bbf94f99a0a442c5",3514],
  ["js/planner/pstore.js","9279926fdf774c3a0b2d1c6356aff229dbd1573ac01f1c6f3e03914e4fd1580c",20188],
  ["js/printhelp.js","b059d51de12c9573765f3cd6738d3e8d6713b3004958e2899a69ba019da5246e",5473],
  ["js/progress.js","33bc52b915a7da69ea98f2743749f723c6e518279dbe72a5ed966d5b00fc93e9",4095],
  ["js/pwa.js","181a0bff53d51c21887459da9b66dc106aa963a73611a86283aafd931955667e",19043],
  ["js/quiz/adapter54.js","20473bcb094025e2d95e7873acbcf9e739ed64601ba92f06bf61f0cd29b19ddf",6576],
  ["js/quiz/adaptive54.js","c27e99ca932e8f5ed599da37f95cf555ef13475d363547bf9f9f236ef1d388b2",14010],
  ["js/quiz/answer.js","cf4da91babffe48d56ad001816e3b1a6b1d1558045a05383c1f07c682a160b82",13692],
  ["js/quiz/availability.js","6da976c5dda2803e8bf8c9e8f416fa88d996ae7b3dae248ca91b59db654094e0",5979],
  ["js/quiz/bank.js","e642b57cf285df47d95e81ae4baf8eb46b0c5e68fa6c84f0f8950e3671945948",22574],
  ["js/quiz/builder.js","858e0697bbf04ac694a5db18946f704c6217c73fe2ed837ab8770efa2ab7de54",41116],
  ["js/quiz/derived-ref.js","43bb2c6750e5373010be0d03fa100dd41b6ac2202ca580ec21fb0a108c961b70",17972],
  ["js/quiz/draft-void.js","062deaac589c9a012a6b7bba81aa5d278a81205eee6d924d80abf9fa853260f6",5918],
  ["js/quiz/fingerprint.js","ee93e82fb62019b93bf0f0f524b0d44543dd24d7899f1c31852fbb354de14c46",4166],
  ["js/quiz/generate.js","b22c73b8f70af732c4d005ec6b9d604c5b276c73250e711f02a1de273e2be156",41210],
  ["js/quiz/handoff-intent.js","deca184dc246057790144e0533311f5696b04a8fde689dc06aac96a1c4dc13d2",6295],
  ["js/quiz/inflect.js","13ee4a750cba7ca03e0cf068f8ecc5b891bcb926d62fb0c2bb47d5a7286e2e56",9099],
  ["js/quiz/lang.js","8d979bdfe385ae7718f91ce674719da5b9f9d8925a23ea6f583e6e41d6599e3d",15159],
  ["js/quiz/matching.js","15086df983bfa905c5ccdc72bbdbf412f38a2c31dbcb86cbc2eb32031e4b0042",2201],
  ["js/quiz/notebook.js","bd164e2c35f687708872d76cba8f7abbe40b72a5ff2615466f4bb85b04e6fe64",11308],
  ["js/quiz/offline-bank.js","d7cca65e9ee1fa9294a571b4d43ff7e3bd494bb39b762ea3c853cd517e0159be",1860],
  ["js/quiz/qsettings.js","fb6c2acca6cd15c3d1875c3b6a6eec17aea04e1a017c4afaa01502c8ff0ddb0a",3465],
  ["js/quiz/qstore.js","25e65e999223bfa346dfb1e430c74cc81525336981b6092e900df2104f7eadb4",29055],
  ["js/quiz/qview.js","5ff0431a0014e9b6268840ee488077e1e04e4cb73ac14d9883644eb15ce48a1c",9244],
  ["js/quiz/render.js","8e7bb3c3a99993aa047ce1ee8ff80fa0892200e623f63d9f7dca36784189a2f0",15570],
  ["js/quiz/results.js","056713b022094f2b174e41e183d1bb37a380a62a1fc71f8f3e47a8d551bf606d",22049],
  ["js/quiz/retest-prefer.js","d61ba72c11fc034dce5d75eef9d8715909dd519988d36dc7744dd06a682ca094",4926],
  ["js/quiz/runner.js","e2bdb9ac6f746551c06070edd4e7b12fa5d0fb4abb3deb92e1c489c5a22ec807",36993],
  ["js/quiz/runtime-format.js","1153e136eeebc49f887dd4d698f4c6988ec5c1b369dc342e2559519d707d7cd2",2096],
  ["js/quiz/scoring.js","00d15e19d43c0f39ddf60da775ba789abd64f7972428a5317582f165547068d3",7821],
  ["js/quiz/smart54.js","7053c7b7893ca0db268386006418e71cbf00413ea698cda51313ec106572406b",14341],
  ["js/quiz/start-guard.js","5a2338a5b38925ff9e8d61f9aeda6793c7289c0c8ea42171381d55f121f5c709",4346],
  ["js/quiz/strategy54.js","61b28f3409c04fd7a829c51ba7d7a2777d89301cce81236f1776849564d1d458",14848],
  ["js/quiz/teacher.js","45420f4a57b85e6176eeec471f49105ba6ba8f6be76cdef5b1bc76575a882f76",27419],
  ["js/quiz/types.js","d0fb27720af7efb283840ebf886df44fc61732a6dc58c065cd8ce3cd70055773",9073],
  ["js/quiz/validate.js","b43e40e7645b7d94dd66789e2e6f1f37efe2714bfd51587d10769745fc12c906",10615],
  ["js/reviewlog.js","5ecf39c2933949a7b6f35814e2fbdc7b1e05ef5f18e16fe3e32a0434614a90a8",8085],
  ["js/search.js","8dbe406287e24475d6ace4a35971c8d476145bcca183fa290703ad6e54cfe25e",13046],
  ["js/settings.js","c0f2343e33d751efee0e09b1d96d43b6851e8019512ca282c415407bda3a1030",6844],
  ["js/site.js","35c90adb0fa8e9a12f9ae3d7d69547ba88a006090f843d50225d93079034b9f8",3329],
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
  ["js/ui.js","a930252a6b173ab7edf84c5cc3f4a9c685e2a691040e9d70ec3d3ae7fac12229",8105],
  ["js/verbforms.js","b973e4d67c23eff50ce1e956e5f96cea550cdf5ab2d2ea09947884005293c666",3167],
  ["js/views/analytics-insight.js","447c6e4866c7d11ffe9bf93af4ebf06fc325d96c8b87176b8f0fbba87bd3dd2a",34861],
  ["js/views/analytics.js","5b69867e41cb8b5d75aa5e26bcbea318206100a67bec391b6bdb6080a7ce4d5d",99380],
  ["js/views/errorbook.js","d08aa3cc11b3d5e415081665be07989914a7abefab86fe33dd14ca2398be01d0",25557],
  ["js/views/flashcards.js","3d55280f12d74ad3be243fe135dd60c1227c5c77dc31d740c632dfadeb026f9d",79103],
  ["js/views/gsat.js","a512fed4c197e931b6ea2f8fd98452b8f2957ab85617d64d2a3f92908939defa",31038],
  ["js/views/home.js","938d516910a05b6bddf123e8aa3d71534327625b6fe46eaa5580f1d5fc6d773e",26722],
  ["js/views/library.js","11805017597f23492abb6f8b8c461401d4aec5d2fa65a381456ec73f451052bd",83908],
  ["js/views/mine.js","4513c4387cb25accadd62072f18e70f6aa8b23afacf8d5bca5f9c256a9341837",19415],
  ["js/views/planner-ui.js","12a6de061193877f6bbdc14ae14bd71edae33ef8fdfdf3fd291c2f08c4a108df",11482],
  ["js/views/planner-wizard.js","8b0bf1527bd60f2422334dc03a56c90756a90196a6e0e0a63ad13bd06c3cdf7a",47829],
  ["js/views/planner.js","b04f26221b1c0be31e7af0a372965df058674ffe9d9aa2282de86313b6922520",64747],
  ["js/views/practice-entry.js","e03c6d7932256136bf6bb258518617aa528662369ff7dbc15bf1ca9ca5049f49",18315],
  ["js/views/quiz.js","4a8382175f05aa58d7dca8e8e9547c5d1bc6e095093303a320a4c3eaa217dbc1",129261],
  ["js/views/review.js","f7e97f47483cca068facde3eed539857577b4f86ffdf148577c234c9d79a37e1",108394],
  ["js/views/settings.js","eedb5f939e2b8a3fef9d34a53bb893b08eb95568f227244ff767b422ca5d86d4",61595],
  ["js/views/tools.js","10dcad7ed3f24e07a0e878d5a5331c7639c6fb7710b8ca0b6af7cf3d3cda0bef",44244],
  ["js/voice.js","332be068b9fb341d54979aa8020999167f225fe8026ff5e4746b90dc7ef5b0d0",2640],
  ["manifest.webmanifest","2321abf555cb965bd70b59a6fea7e20501a2c6ff9f10ad39a4b5c160a035a941",1051],
  ["vendor/ts-fsrs-5.4.2/index.mjs","ad4a4b3b7e259fcbf02764454c8f9db4ea3bf5aae2f473198129ecb7728f1a19",61245],
];
const EXTRA = [
  ["data/levels/L1/detail-01.json","fb03c75555f5778060910358191c83c4fbfd62d85ad6fab9f2fa9f673f59357a",188316,1],
  ["data/levels/L1/detail-02.json","643742b2c9c1f64b358eca5361204ace1f9a658e9ffa6a2d8da9d64456d0b830",187219,1],
  ["data/levels/L1/detail-03.json","9c8fe8d0d9c213d1d46fd438137c46ac3fcd6c6ef67cd88a0f13796480f60c25",168497,1],
  ["data/levels/L1/detail-04.json","a0a0d6ae98d6fab928da4639e301fa57a6923295f3bdf2cd3e6acebf69b6fc0d",140633,1],
  ["data/levels/L1/detail-05.json","48a91082542f9b88feba61a5f8329dc641e50e9f61b81dcac223507fb33482d1",148440,1],
  ["data/levels/L1/detail-06.json","b08dc285776284d212542d39c32e17b9a98e5d2b2834fb0a9fbad0066993ce18",130551,1],
  ["data/levels/L1/detail-07.json","f2d2fdd67749d18334bf641dda4939243396ca9c7b22fb384dde03e9e08cc307",159185,1],
  ["data/levels/L1/detail-08.json","c334cdc17943d3f830613201a5634760e38ca1107be832ec0a2817df7de98c21",169255,1],
  ["data/levels/L1/detail-09.json","80c999a2cf2c4fb965efa03452d906d05d17c9e1bc454e0e528925d4cab34b82",168740,1],
  ["data/levels/L1/detail-10.json","a3f54f12294c07cc8c7cdc4a7581d4d11c5af55203c5aad440f493cb3eb6c253",177228,1],
  ["data/levels/L1/detail-11.json","4431ca8489f7190d254acef72742b9105f0741eea57c40cefc93953948cfaa23",2029,1],
  ["data/levels/L2/detail-01.json","445b4c886f11ab90180a7d717c275fa9b2ad565eadedfaff4d9fb1786e7529ce",196864,2],
  ["data/levels/L2/detail-02.json","80cf52a6b00ccbac63978f7003429ae28712433fb2b3e49b1fc143563c22d75b",184044,2],
  ["data/levels/L2/detail-03.json","73d7b88287fe119bb14d76dc6c8202e1ac8e5b3b76ac24c7b8a28594d1075b78",159592,2],
  ["data/levels/L2/detail-04.json","4eada392417306905613fa02b8e6f8a9b03f03d7b9c93eee4a828d9a30ab0820",136812,2],
  ["data/levels/L2/detail-05.json","747055853057b104505b3cba6ab395e802ef0dece4f8bb290f54d6edabcfa239",119884,2],
  ["data/levels/L2/detail-06.json","56ce8a791c6123e16b053dd9889c4f00590fa54a412a73d5e9364da8a35afeac",124508,2],
  ["data/levels/L2/detail-07.json","8a4ff3bb480d186333b74d1ba8944b6aec701e8038c04d212b96d9f76ddbbaf5",128656,2],
  ["data/levels/L2/detail-08.json","50cdf9dbdf820c67a8da3f7cf4cd2d1f39b48f06d739f840d51b5caa8531dd36",150672,2],
  ["data/levels/L2/detail-09.json","ee10952df20b67f0fa121f235f2ae975f23bc58eec1202e718a3c1abfbd1ca6d",166931,2],
  ["data/levels/L2/detail-10.json","3c3e6e5902d388812a70929a8119fcd6ffb0c860ee3ddf9b19742995aff4a1a5",155675,2],
  ["data/levels/L2/detail-11.json","33a0115fefaf5e1d04a9b981178ed6c33fa9ec1bd87da9a2e506a24fdb6eb71b",2792,2],
  ["data/levels/L3/detail-01.json","0ab024f6eb0ad31ed0a3a469fcabfa0432e68a8248a42ed67529b13e969b7782",184957,3],
  ["data/levels/L3/detail-02.json","e11f6a9a68b1f1071ccf0555752fb71fa7ff60e0234083b7dc7c2db209dd6b36",179123,3],
  ["data/levels/L3/detail-03.json","745d785537be70609ea414b3d12855f906cbaa9e70ae1d9641dc082771d5cd5b",164984,3],
  ["data/levels/L3/detail-04.json","e8df6e443d3bd8f752ba98bf296f9d54fc520ee8181bbca2c08c56a926583408",130016,3],
  ["data/levels/L3/detail-05.json","966618f861592988544d7e27adc8cd18a5363b98db8015e547ce37de1d33d65f",110840,3],
  ["data/levels/L3/detail-06.json","8deb5da66f0a373b75f4cb0ab72117876eaa8b5afe312d25e8f4629fb098008b",117605,3],
  ["data/levels/L3/detail-07.json","db46ada55e65517f62e0cbc9a2d3f8c35b6950a7c0663cc0b9b2cf6f8d1ff13e",126746,3],
  ["data/levels/L3/detail-08.json","daf3b601a5954971a8cb6cf04995aa545d674fde295cca098b8e8b977805eae3",147375,3],
  ["data/levels/L3/detail-09.json","7825d123e0fef49d0c5a2b079f4f62cd837793207e8eeaaaa6848e92e8408ab6",150686,3],
  ["data/levels/L3/detail-10.json","b1112746a45fa382010a6de09448e71045a42c7e4fab3243b74372e7725014b2",148499,3],
  ["data/levels/L3/detail-11.json","971c5b61d7d104b1b6927664564f689b3b0d82fe2ec0e460b4d213a81d1175b1",3790,3],
  ["data/levels/L4/detail-01.json","476c8c7905bbc82558d0e0b35c5871c02e9e8c82a3cce374bc0a7a4c1add747b",188722,4],
  ["data/levels/L4/detail-02.json","5aab1014ce1e35e74aea2cd4e7bd1a7e9bf4a82b39b472100b65dd5946bdc155",164569,4],
  ["data/levels/L4/detail-03.json","c460d345de5408c59e50ad70fb47c436819b862967d17b9e3b6020cb20c6a978",176993,4],
  ["data/levels/L4/detail-04.json","57f82b866167a2c2b717cce3e2ab5d126b9c91fdf7635fe745bbac670eea49d2",130783,4],
  ["data/levels/L4/detail-05.json","060016ec9ca81dce6e2f45bc08909e8011a022325a6b9dfc34aaaaf82fdeeea6",119878,4],
  ["data/levels/L4/detail-06.json","30fc1f4248023adabaed9c166550a4b8e5fd6f2f5a3aaf84a0e95b0b1f778d42",131880,4],
  ["data/levels/L4/detail-07.json","5324fb610d269fb97bbd3c5430fa83bca1986a766d38081f98f7b72b2353f041",125707,4],
  ["data/levels/L4/detail-08.json","1d8fe54c451c28951cc785379726f698f32926b6ffbb5f83e147dbcd5e3dde21",142688,4],
  ["data/levels/L4/detail-09.json","b4ad9dbfd9ac9406ca421e8530705630fc63c9cd4f567579b0739410763d4fd5",166979,4],
  ["data/levels/L4/detail-10.json","18470b8b29329c1a52900f8d4c9d6ab17bc1003d475fcb53a00f2983db43044a",160164,4],
  ["data/levels/L4/detail-11.json","f8c9e005571c9a2ab518676057b64d8e512e442f5c327e4b7702eca2e68b3176",3231,4],
  ["data/levels/L5/detail-01.json","f3c73471d96a088db06fd00e69dea965b8335f2a4c03d2a32b1cb6943084dde2",178646,5],
  ["data/levels/L5/detail-02.json","f9273b179004c8bb793ce12c734e38f4dcf17554eed7e6688ece19d91341b48b",162977,5],
  ["data/levels/L5/detail-03.json","0e365a9de088ae7c7a48eb40a77fdc4eb6a266b56ac1e17c785fff1011503294",165374,5],
  ["data/levels/L5/detail-04.json","bcbb102fce2900557030a4329713e7447ede1e75351cb6a665fe7d6c3944c9e5",133845,5],
  ["data/levels/L5/detail-05.json","a9ff22f168723f90be610caa4b56eaefc1176f54bbb8c081ec160ed814dd0f1c",126509,5],
  ["data/levels/L5/detail-06.json","50191085df70de70fe4b9d88df2a02cdb40d92bb54b7f1d759fa0df1a706a847",137031,5],
  ["data/levels/L5/detail-07.json","18ca2d3519d6d59d5466d9bc61ff4e692e7507887705ce1815ba72adf943da3e",157571,5],
  ["data/levels/L5/detail-08.json","0db3ad008130cf18dea1a3d22b35c203eb73f8ce10a32cfd767668a1efb97124",166919,5],
  ["data/levels/L5/detail-09.json","86952009f89062344b8e80a0647c4714d1664fcf7dd51995b61949e28fbe0e4e",164204,5],
  ["data/levels/L5/detail-10.json","78f857410594b72f8b1fb4c1153b113e19d8bb61472b71d441da925b2ac821fa",162213,5],
  ["data/levels/L5/detail-11.json","73f73663b5d78396d6676230ad63407daf08bcb84ff32d6a410139fc126061bb",5108,5],
  ["data/levels/L6/detail-01.json","ea5e2187caa559e41c6ed4af8998146dbd34a7fa9228f29e9f856000cd7a89a7",170588,6],
  ["data/levels/L6/detail-02.json","fa89d1555a6484cfad2c3e9e68578b3a2dd5bf3203e7d4f47adabea4fb46da2b",163863,6],
  ["data/levels/L6/detail-03.json","13f555a9d34617db8c323d78970b5da123d50b2343330edcd4f0871f1a66e028",163565,6],
  ["data/levels/L6/detail-04.json","0f90f73da5c58925719814f289acd1e2331a3344ca1c70eb6fd92de4c001330a",140805,6],
  ["data/levels/L6/detail-05.json","0f3fc1b9b1ad024aa762a5c6a47dbb645054fccc7d2bbdc1fe9628d108f2109f",130641,6],
  ["data/levels/L6/detail-06.json","45557612f5867bc796b7757f52b9358b173cdfce4575a040002d413048acb641",127328,6],
  ["data/levels/L6/detail-07.json","685c52daa232a789ad46ca83743c7b6fe1b5e7b135f7972deb6bc0b0e0da798c",136456,6],
  ["data/levels/L6/detail-08.json","0a2c7b92d5155f1a6b9887bedfc9f55b64c3152953ea638232e2d997d941f217",157033,6],
  ["data/levels/L6/detail-09.json","bfc7de4e6c4dc0d0440cb1213cb2833a47f89b1048e7767975a77ade60ee8fbd",170035,6],
  ["data/levels/L6/detail-10.json","d4862d0180aad981085cc39e2c5755bb16613965a789da1e4e056f040c3d28dd",166456,6],
  ["data/levels/L6/detail-11.json","b9b668cc4bf05b48a8ce3c3e389caa851ba8a7c80ec84430cb1bd3dbe9ec357f",3049,6],
  ["data/quiz/L1/cloze-choice.json","6999b34812ce851a22bf49ed0964e04dd8ae37f2f2b1fad07f3cf82ef72a1566",452413,1],
  ["data/quiz/L1/cloze-typing.json","2199845faff7e5044f668ea2d777b4fe4e3114d864f7fc84090201ad3356eee0",82724,1],
  ["data/quiz/L1/gsat-mock.json","3600ff7b305efe603a967ef5e2ea04b75f031709f4c1c532fc3cd1374033eac9",186748,1],
  ["data/quiz/L1/listen-spell.json","844affb2109185b4ebc5cda4bbdd9f020f371a90ab1520121ed32e5500cf0c16",72122,1],
  ["data/quiz/L1/listening.json","f3959db62b5059891ec4bf9b3788d5f386ba82624b10c25bbd8aa0075faba914",8994,1],
  ["data/quiz/L1/matching.json","5efab5891bc4bb7cf6240003428226a16e40ad66b96262bfcc72f654b93088de",248,1],
  ["data/quiz/L1/meaning-choice.json","c2c43dce1b38058925d6984ec0bea583f2d20ef5304abc17ff9374886a1f1901",108348,1],
  ["data/quiz/L1/polysemy.json","41669054f678758bad295e213a2110740599da7bdf60bc52ed44182adcef59b7",1312830,1],
  ["data/quiz/L1/pos-choice.json","613e000c301a1f4d6cad9812b8eccb72d28684a3d4f2eb45e5511dcee02f5d8c",99064,1],
  ["data/quiz/L1/preposition.json","bf51e32e771c47f424b6d5b32c7c5a6a83709023680a025e3df4099058d59287",148133,1],
  ["data/quiz/L1/rare-sense.json","b2d858a26a79fc570bda7b783da9a9fc5777113732c4aac6038b5fc2ffb852c4",173882,1],
  ["data/quiz/L1/spelling.json","633d1198b229131a15d1af5bbaf78af59c87a9a964bcb6af0001bebd3acbb9e1",2645715,1],
  ["data/quiz/L1/word-choice.json","d06f0bb31c58bb5c32d136f8389fe6af7f200ca4281781f5b04bcad8bf80b858",4848158,1],
  ["data/quiz/L2/cloze-choice.json","5480983b5a27d460a07dfc8dfd3d3cd565d1c5d1eee0fdef35bd95ba66773941",513905,2],
  ["data/quiz/L2/cloze-typing.json","d465ffc35fe8bf649e87a9456d990df8f70aa4f78e3df93e5447450f068e490d",80054,2],
  ["data/quiz/L2/gsat-mock.json","bb11948e809b8348f0999ff4476887c649e745031c9875f324dafee9f43f5ae6",233537,2],
  ["data/quiz/L2/listen-spell.json","cef88c8ae7fec0625a6066dc9dc592c1e63795ef38d80051e1c66486a08bb008",53288,2],
  ["data/quiz/L2/meaning-choice.json","96c2802e9ca5270a67c05dc280cc4d59077380c4ecd9b1f688787131afed9ca2",174417,2],
  ["data/quiz/L2/polysemy.json","09bd6be34d39d0b83c49414fbdeb3dc4635bcce094b7c3e8fef8d05fa1e0fa6a",900788,2],
  ["data/quiz/L2/pos-choice.json","f11c8137f0eaf0032fdf85d7592a9c341573fca25805418d351ad0f1958e3a4f",97685,2],
  ["data/quiz/L2/preposition.json","81e33604d56f5f35a7034798125be742b162a74b993cd2cbe10d628b9a304b41",119177,2],
  ["data/quiz/L2/rare-sense.json","8fb81b4a11a0d71749ef84d42b69581e2a430983bc4cf32c2c9ba03e2c0d2a4d",161136,2],
  ["data/quiz/L2/spelling.json","17ceaccd3b58bc0f88687ea65e4da8d856ffa7d6076ec04f834506ce84ae4f74",2171356,2],
  ["data/quiz/L2/word-choice.json","13033d1fc8094089d258a0d4f6e00902dbf426c05d1ba2f8fd2eacc79ad18be5",4374046,2],
  ["data/quiz/L3/cloze-choice.json","5b4228a4b7fc88a7a5d85ed6355ca059bc022deaa309e6b12c964078b17a96ac",510620,3],
  ["data/quiz/L3/cloze-typing.json","fd670a1d4d9dce53411e213c4e2a576649cbec85b418a588149363be34e14d0b",64857,3],
  ["data/quiz/L3/gsat-mock.json","9f96194a24e71029b6a59d5b9116c98ea96b511fc9565d0a4d1fb9cead527463",257050,3],
  ["data/quiz/L3/listen-spell.json","bd9df2efbb6db28c841d55f6cc3e20f133d7242b0d1f9c67d06fe43fb2dcd9ee",49258,3],
  ["data/quiz/L3/listening.json","81724c4d2d02183fe57732a6837616cd4fb64dcd4f8c0480019eeaa5135ce0bf",15969,3],
  ["data/quiz/L3/matching.json","e7404c98911c7d433a63ebb41247447701a7bdb6715e58b4430681c94c558f6d",236,3],
  ["data/quiz/L3/meaning-choice.json","529cb9d2d27daa2c103a6c40d09761efc9dbdaeccb006ad80bbde47ba2bb48f6",113408,3],
  ["data/quiz/L3/polysemy.json","748fbcd78e247a929b54b866b20ae4b0e616d7fb040ba3c80a5e2142a9100cae",717739,3],
  ["data/quiz/L3/pos-choice.json","c9f602165708df7abdf511a075c49bc07877bf6b00332cc53034a924b3344b54",78435,3],
  ["data/quiz/L3/preposition.json","e9324ed0d2569819da5db80048ba61e7ddc0eebce00833b16de18464dd784992",124561,3],
  ["data/quiz/L3/rare-sense.json","6a4e82f0f61122094cafe6b82fef11b38834e483d13d78802610c018d8939ed5",161664,3],
  ["data/quiz/L3/spelling.json","f59bc4d92bf84deeb12f72a4bb41bcacb816b0d9473e1136755741916ef17b97",1970441,3],
  ["data/quiz/L3/word-choice.json","a8fc808f1c2486b4f79885812b160d2c4b4748fc9f5ae884cc3c9636cbf1a95d",3963686,3],
  ["data/quiz/L4/cloze-choice.json","534e872fee8df66c0f21244462d8f3dc8bad64896b3a0c40e159a41804d29034",509371,4],
  ["data/quiz/L4/cloze-typing.json","1536f5ffcd4cb1ab2035365523069778e7a810860f12fab0afd061c8aff66e55",47392,4],
  ["data/quiz/L4/gsat-mock.json","78360e209e4cb11dabca65362b969d39aa82d8e1cd80771602b5aebeb586dfa0",299807,4],
  ["data/quiz/L4/listen-spell.json","c8efb96832499c8ca6543c621a73ff7dca348959ceb8b0aa5cfdf5ccf85a38f6",26378,4],
  ["data/quiz/L4/listening.json","4fd1d6e8dc712e557e3920b2ac30958e45a02d713d86ae1433114eeb70a5a03b",15430,4],
  ["data/quiz/L4/matching.json","401fc4925e25401c63601f38c855d3a321e1dcf231a74371e819a425753908b8",276,4],
  ["data/quiz/L4/meaning-choice.json","c4eabda6c6ea6c086788c6ccabb4c60ef0f4ec0281507c4b362a1ccbbdd0b222",103026,4],
  ["data/quiz/L4/polysemy.json","66142a4864b3fc2ceabc09af0a0d0a375316c2039b3bebbb568286010459f906",688901,4],
  ["data/quiz/L4/pos-choice.json","e1ed7e1d6558a28a9edddf750463a9e3c34247ddd06f7f6fcb7b554eb948c6c2",63937,4],
  ["data/quiz/L4/preposition.json","d525c81e084644e83d1ff335aa55a4a1867f0327991f978bb05e28ae023f2014",139352,4],
  ["data/quiz/L4/rare-sense.json","66e4c8a56f54f3890ab5c476f7811331be45a722885d3e202152a263112f69fc",145029,4],
  ["data/quiz/L4/spelling.json","cea4c037cca2a458e9d3184d4794a561090b3e9eadf12b39163e2ae345f96a53",1833973,4],
  ["data/quiz/L4/word-choice.json","35375a596225dddec00792e953c40da5a605be8ee4c0a8024f5ece8364918e1e",3917686,4],
  ["data/quiz/L5/cloze-choice.json","fab74ff1c0a854c6b507bdad9a0d64e72b193a894a1f3a3b6588bf2f15fd875b",533433,5],
  ["data/quiz/L5/cloze-typing.json","bd649db0b0e44ec62de8837041b4b26826aee735d8dda0416671ea40dde74f39",63032,5],
  ["data/quiz/L5/gsat-mock.json","ee05f6133a747277d67bcf60302a054da51f8a3657db4d1f37ed384feb3d77d0",336223,5],
  ["data/quiz/L5/listen-spell.json","badd3d8257fc1fd303b0f9b2ebc3f2c7d7e2181531b19c402e6962a6ad40869d",26644,5],
  ["data/quiz/L5/listening.json","4f8afcb763af9ebcb16b43ad7df9f1dc60341d8016b1a06a66c28c150931f319",15407,5],
  ["data/quiz/L5/matching.json","2db4989b2034f8b626b2f7268d9d18dd78b2f118059efaaafc92b4dd3cfa36ba",236,5],
  ["data/quiz/L5/meaning-choice.json","e840599b385529710ac02d41534d8cba38afe94df189472debe4dd31788b718b",104770,5],
  ["data/quiz/L5/polysemy.json","89a653e9adbcc7af343aaa0db7133dd92625876e7085151cfdb8cf09280979a1",669127,5],
  ["data/quiz/L5/pos-choice.json","3ea196047821a85f141e89e210c613e34a2137ce1ebfa136e05f6e4d958a9f5f",71275,5],
  ["data/quiz/L5/preposition.json","af9751777bf41add7d10ac4c90e4a8f9ba736687282679285735f26fb9279fd3",121646,5],
  ["data/quiz/L5/rare-sense.json","04310bd43244472d9057fb530c991993620934ed4ab754f47550685570f18516",110263,5],
  ["data/quiz/L5/spelling.json","3bbaa92ea2189402a4c393ddcb64b8c72f95cf66ffd73945f8c3caf3b393471c",1862988,5],
  ["data/quiz/L5/word-choice.json","e8f3aa23afa79b1704fb0b00b53c46c31beae2aab59f92288eca5310eed419ec",3891911,5],
  ["data/quiz/L6/cloze-choice.json","28dea3b597709404399e432402e1c3452144244b2962429bb740adffb021d0ce",561929,6],
  ["data/quiz/L6/cloze-typing.json","bdb17486df0ae1a8eea5c2fc95beff7a65c7222e4c0f64e3b2483277d9a5913c",39028,6],
  ["data/quiz/L6/gsat-mock.json","f2af12a081871c4cbeefbdff9ec80fcc54fea5b72c3ffde8f6edc2442ea6f82a",337018,6],
  ["data/quiz/L6/listen-spell.json","b64269eaab8776f2fe8f89f1682716eee6f3c27950e4c4138be656751d881aff",23435,6],
  ["data/quiz/L6/listening.json","9fcc9d7ec836d44d3beee2abd304c0f11cf6049a95245b4851a3733d1c9f423b",31225,6],
  ["data/quiz/L6/matching.json","0e1abfa6833e8fe9584cff4442b23c455321b27c03a1221c4a5f47272d48cee7",248,6],
  ["data/quiz/L6/meaning-choice.json","97d1e6607cabc6bc9366b91a70babc256f54d4a854315186c67efaf590637fe9",78722,6],
  ["data/quiz/L6/polysemy.json","e8bf051712cf00d005bdbcab07907d1c2db7510affaadb4075d580fe503becda",587332,6],
  ["data/quiz/L6/pos-choice.json","b177d4258ed1ca9db904fb80b3fa98be24700f192a152c3ec1067194e5586d36",64837,6],
  ["data/quiz/L6/preposition.json","1efac6c899061eecfd3f430f1debdbb27423e4f1912ab81437d05c044fdfac9b",105611,6],
  ["data/quiz/L6/rare-sense.json","f55a21a55924431164b9482bf498e6f0ddd8b5bc185ba6e3632a9235f2feff8c",87826,6],
  ["data/quiz/L6/spelling.json","b987754f0e1f6bb1c80a17cf3607681f74b24f5dee6e7074de76762706e31b2c",1770125,6],
  ["data/quiz/L6/word-choice.json","76697f1c3a5b8d966d5a41346657d94ac7f00240bed5c0f5c35076ee8b5ee0e6",3711831,6],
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

/* 啟用新版時，把舊快取中「安裝之後才下載」的分級檔案搬過來 (只搬雜湊與新版相同的)；級別標記在該級檔案齊全時一併保留。
   已改版的檔案不搬，之後使用時再下載。任何錯誤 (例如空間不足) 都不影響啟用。 */
async function carryOver(olds) {
  const cache = await caches.open(CACHE);
  for (const name of olds) {
    const old = await caches.open(name);
    for (const { url } of await old.keys()) {
      const it = ITEMS.get(url);
      if (!it || it.core || await cache.match(url)) continue;
      const r = await old.match(url);
      if (r && r.headers.get('X-V6k-Hash') === it.h) await cache.put(url, r);
    }
  }
  const have = await readMarks(cache);
  for (const [lv, info] of await markedLevels(olds)) {
    if (have.has(lv)) continue;
    let all = true;
    for (const [url, it] of ITEMS) if (!it.core && it.lv === lv && !(await cache.match(url))) { all = false; break; }
    if (all) await setMark(cache, lv, info);
  }
}
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const olds = await ownOldCaches();
    if (olds.length) { try { await carryOver(olds); } catch (err) { console.warn('[sw] carry-over', err); } }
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
