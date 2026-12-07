# KAILU CREATION – My Orders / Customer Tracking Setup (GitHub Pages only)

આ દસ્તાવેજ સુધારેલી Customer Order Tracking સુવિધા deploy કરવા માટે છે.

## Hosting Architecture

- Frontend અને static files: **GitHub Pages** (`index.html`, `style.css`, `script.js`, `products-data.js`, `pincode-serviceability.js`, `images/` વગેરે).
- Private Google Sheet read/write: **હાલનું Google Apps Script Web App (`Code.gs`)**.
- **Cloudflare, Cloudflare Workers, Cloudflare Pages Functions અથવા કોઈ અલગ Cloudflare backend જરૂરી નથી અને આ build માં ઉમેરેલા નથી.**
- GitHub Pages static hosting છે; તે પોતે private Google Sheet માટે server-side code ચલાવતું નથી. તેથી Google Sheet સુધી સુરક્ષિત પ્રવેશ માટે હાલનું Apps Script backend જ વપરાય છે.

## Files changed

- `index.html` – Header માં My Orders shortcut, verification modal, order list, Edit modal, Cancel confirmation અને main handler bind ન થાય ત્યારે Popup ખોલતો compatibility fallback ઉમેર્યો. `script.js` માટે cache-busting version પણ અપડેટ કર્યું.
- `style.css` – KAILU Dark Green / Gold theme પ્રમાણે responsive tracking UI ઉમેર્યું.
- `script.js` – POST form + hidden iframe tracking transport, customer verification, orders/cards rendering, product photo mapping, edit/cancel UI અને Back navigation ઉમેર્યા. હાલનું checkout/order submission/WhatsApp/Pixel flow જાળવ્યું.
- `Code.gs` – Tracking POST actions, server-side name/mobile match, customer order filtering, edit/cancel permission checks, rate limit, trusted catalogue/pincode validation અને header-name આધારિત Sheet updates ઉમેર્યા.
- `ORDER-TRACKING-SETUP-GU.md` – આ deployment guide.

`products-data.js`, `pincode-serviceability.js`, product photos, Meta catalogue CSV અને supplied Demo XLSX ને બદલ્યા નથી.

## 1. Google Apps Script અપડેટ કરો

1. હાલની Google Sheet સાથે જોડાયેલ Google Apps Script project ખોલો.
2. હાલના `Code.gs` નો backup રાખો.
3. ZIP માંથી નવો `Code.gs` સંપૂર્ણ રીતે Apps Script editor માં મૂકો. તેમાં હાલના `SHEET_ID`, `SHEET_NAME`, `doGet()` verify / verifyFrame અને action-less `doPost()` order submission logic જાળવેલા છે.
4. Apps Script માં **Project Settings → Script Properties** ખોલો.
5. નીચેના બે properties તપાસો:

   - `KAILU_PRODUCTS_DATA_URL` – public `products-data.js` નું સંપૂર્ણ HTTPS URL.
   - `KAILU_PINCODE_DATA_URL` – public `pincode-serviceability.js` નું સંપૂર્ણ HTTPS URL.

   Default URL આ build માં `https://kailucreation.in/products-data.js` અને `https://kailucreation.in/pincode-serviceability.js` છે. આ URLs માત્ર ત્યારે રાખો જ્યારે તમારું GitHub Pages deployment આ જ public URLs પર આ ફાઇલો આપે. GitHub Pages નો project URL અલગ હોય તો વાસ્તવિક URL સેટ કરો, ઉદાહરણરૂપે `https://OWNER.github.io/REPOSITORY/products-data.js` અને `https://OWNER.github.io/REPOSITORY/pincode-serviceability.js`.

6. Apps Script editor માં `authorizeTrackingServices()` પસંદ કરીને Run કરો. પ્રથમ વખત Google permissions મંજૂર કરો. સફળ output માં product count અને sample PIN 394130 ની વિગતો આવવી જોઈએ. આ પગલું નિષ્ફળ જાય તો public file URL અથવા access સુધાર્યા વિના Tracking Edit સક્ષમ થશે નહીં.
7. પહેલાં Google Sheet ની **File → Make a copy** કરીને Test Spreadsheet બનાવો. Production `Code.gs` માં `SHEET_ID` હાલનો જ રાખેલો છે; test કરવા માટે અલગ Apps Script test copy માં `SHEET_ID` ને Test Spreadsheet ID થી બદલો. એ test copy માં `setupOrdersSheet()` એક વખત Run કરો. આ function order rows clear/rewrite/reorder કરતું નથી; તે header name પ્રમાણે ગાયબ જરૂરી tracking columns છેલ્લે ઉમેરે છે. Demo માં `AWB ID` S કૉલમમાં હોય તો એ જ S માં રહે અને નવા columns તેના પછી ઉમેરાય.
8. Test copy પર verification/edit/cancel ચકાસ્યા પછી production Apps Script માં original `SHEET_ID` યથાવત્ રાખીને નવો `Code.gs` publish કરો. Production પર `setupOrdersSheet()` ચલાવવું હોય તો જાણીને ચલાવો: તે existing rows બદલતું નથી, પણ ગાયબ tracking headers છેલ્લે append કરશે.
9. **Deploy → Manage deployments → Edit** માં હાલના Web App deployment ને **New version** સાથે update કરો. એ જ deployment update કરવાથી હાલનો `GOOGLE_SCRIPT_URL` બદલવાની જરૂર રહેતી નથી.
10. Web App access તમારી Google Workspace policy મુજબ ઉપલબ્ધ હોય તે રીતે સેટ કરો. સામાન્ય public storefront deployment માટે `Execute as: Me` અને `Who has access: Anyone` જરૂરી હોઈ શકે છે. જો તમારી સંસ્થા `Anyone` access રોકે છે, તો આ deployment public ગ્રાહકો માટે કામ નહીં કરે.

## 2. Admin status update token (વૈકલ્પિક)

જો અલગ admin POST action વડે Status / AWB અપડેટ કરવો હોય, તો Script Properties માં મજબૂત random value સાથે `KAILU_ADMIN_TOKEN` ઉમેરો. આ token **ક્યારેય** `index.html`, `script.js`, GitHub repository અથવા customer browser માં ન મૂકો. Backend નો `updateOrderStatus` action આ token ચકાસે છે. Google Sheet માંથી સીધું status/AWB edit કરવાનું ચાલુ રાખી શકો છો; Customer Tracking તે જ Sheet values વાંચશે.

## 3. GitHub Pages publish કરો

1. ZIP ના project root ના બધા files/folders તમારી હાલની GitHub repository માં upload/commit કરો.
2. GitHub repository માં **Settings → Pages** પર હાલની branch અને folder configuration જાળવો.
3. GitHub Pages publish થયા પછી `index.html`, `script.js?v=20261207-my-orders-click-fix-2`, `products-data.js` અને `pincode-serviceability.js` public HTTPS URL પર ખૂલે છે તેની ચકાસણી કરો. Publish પછી Chrome માં hard refresh (`Ctrl+Shift+R`) કરો.
4. જો custom domain વાપરો છો તો તે GitHub Pages પર જ point થવો જોઈએ. Cloudflare DNS/Worker/Pages Function ઉમેરવાની જરૂર નથી.
5. `Code.gs` deployment નું Web App URL અને `script.js` માં રહેલો `GOOGLE_SCRIPT_URL` એક જ હોવાની ખાતરી કરો. આ ZIP માં હાલનો URL બદલ્યો નથી.

## 4. Sheet columns

મૂળ A:R columns અને તેમના ક્રમને બદલ્યા વગર રાખવામાં આવે છે. Tracking `AWB ID`, `Cancellation Date` અને `Last Updated` ને header name દ્વારા શોધે છે. જો `AWB ID` પહેલેથી S માં હોય તો તે જાળવાય છે અને બે નવા tracking columns તેની પાછળ ઉમેરાય છે. Existing order rows migrate, clear કે rewrite થતા નથી.

## 5. Customer Tracking behavior

- Name: આગળ/પાછળની spaces દૂર, આંતરિક multiple spaces એકમાં, case-insensitive comparison.
- Mobile: ફક્ત `^[6-9][0-9]{9}$` સ્વીકારાય છે.
- Backend એ જ row માં Customer Name **અને** Mobile Number બંને match થાય ત્યારે જ તે Order ID પરત આપે છે.
- Browser ને આખી Sheet મોકલાતી નથી; ફક્ત ચકાસાયેલા ગ્રાહકના orders મોકલાય છે.
- Edit/Cancel માટે backend દરેક request વખતે identity, Order ID, status અને AWB ફરી ચકાસે છે.
- Edit/Cancel માત્ર `New`, `Order Received`, `Order Confirmed`, `Processing`, `Packed` અને ખાલી AWB પર જ મંજૂર છે.
- Edit દરમિયાન price backend public trusted `products-data.js` માંથી મેળવે છે; total ફરીથી ગણાય છે.
- Pincode backend public trusted `pincode-serviceability.js` માંથી ચકાસે છે અને COD ઉપલબ્ધ હોવું જરૂરી છે.
- Customer Name/Mobile બદલાય ત્યારે verified જૂની identity સાથે જોડાયેલા બધા orders માં તે બે identity fields અપડેટ થાય છે.
- Cancel એક જ row માં `Order Status = Cancelled`, `Cancellation Date` અને `Last Updated` સેટ કરે છે.

## 6. Deployment પછી ફરજિયાત ટેસ્ટ

વાસ્તવિક customer data ને બદલે Demo/Test Sheet copy અને test orders વાપરો.

1. સાચા Name + Mobile વડે એકથી વધુ order rows મેળવો.
2. માત્ર Name સાચું / માત્ર Mobile સાચો / બંને ખોટાં – દરેક વખતે order list ન મળવી જોઈએ.
3. Name ના capital/small letters અને વધારાના spaces ફેરવી verification કરો.
4. એક order માં બહુવિધ `Items` lines હોય ત્યારે એક Order Card માં અલગ item photos/details દેખાય તે ચકાસો.
5. દરેક SKU photo અને fallback image લોડ થતી ચકાસો.
6. `New`, `Processing`, `Packed` પર Edit/Cancel; `Shipping`, `Shipped`, `Out for Delivery`, `Delivered`, `Cancelled` પર બંને બંધ હોવા જોઈએ.
7. AWB ભરેલા order પર status editable દેખાય નહીં.
8. Edit માં size/qty/pincode બદલી Sheet માં SKU, Items, Qty, City, State, Total યોગ્ય રીતે અપડેટ થાય તે ચકાસો.
9. Cancel પછી એ જ Order ID ની એક જ row `Cancelled` બને અને બીજી વાર Cancel ન થાય.
10. નવો checkout order પહેલાની જેમ save થાય, verify થાય અને `Order Request Submitted!` popup તથા Meta Pixel / WhatsApp flow અસરગ્રસ્ત ન થાય.
11. Android Chrome, Facebook/Instagram in-app browser, iPhone Safari, iOS in-app browser, Edge અને desktop Chrome માં tracking POST પ્રતિભાવ આવે તે ચકાસો.

## Validation limitation

આ ZIP પર HTML/JavaScript/Apps Script syntax અને static/unit-level checks જ ચલાવી શકાયા છે. આ કાર્યસ્થળમાંથી Google account અથવા live Apps Script deployment access ન હોવાથી વાસ્તવિક Google Sheet update, live Apps Script redirect/postMessage, અને listed mobile browsers પર end-to-end test કરવામાં આવ્યા નથી. તેથી deployment પછી ઉપરના test cases પૂર્ણ થયા વગર customer traffic માટે live જાહેર ન કરો.
