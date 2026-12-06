# Projektowanie Silnika 3D Origami

---

## You

jakby zrobić taki silnik 3d do origami cnie, kartę dzielimy zasadniczo po zgięciu wyznaczamy na płaszczyźnie linię cięcia, i całą siatkę przeliczamy

---

## AI Studio

Twoja intuicja jest bardzo trafna – dokładnie tak działają interaktywne silniki do origami typu *"narysuj linię i zegnij"* (np. w grach logicznych czy prostych edytorach). W grafice 3D nazywa się to podejściem **geometrycznym / sekwencyjnym cięciem płaszczyzną** (ang. *planar mesh splitting*).

Choć na pierwszy rzut oka brzmi to jak: *"przetnij trójkąty i obróć połowę"*, przy implementacji wyskakuje kilka genialnych problemów z geometrii obliczeniowej. Oto jak zaprojektować taki silnik od zera, żeby się nie wysypał po 3 zgięciach:

---

### 1. Struktura danych: Zapomnij o samych trójkątach (N-kąty / Half-Edge)
Jeśli zaczniesz od kwadratu złożonego z 2 trójkątów i po każdym zgięciu będziesz ciął trójkąty na kolejne trójkąty, po 10 zgięciach dostaniesz siatkę pełną mikroskopijnych, podłużnych "igieł" (*sliver triangles*). To zabije precyzję obliczeń.

* **Jak to zrobić dobrze:** Przechowuj siatkę jako **wielokąty wypukłe (N-gons)**, najlepiej w strukturze **Half-Edge (DCEL)**.
* Dopiero na sam koniec, tuż przed wysłaniem danych do karty graficznej (GPU), triangulujesz te wielokąty (np. prostym *triangle fan*, bo wielokąt wypukły łatwo pociąć na trójkąty).
* Dzięki temu po 20 zgięciach Twoja siatka jest nadal czysta i logiczna.

### 2. Algorytm zgięcia (Cięcie płaszczyzną)
Kiedy użytkownik rysuje linię na ekranie:
1. Rzutujesz tę linię na płaszczyznę (albo tworzysz płaszczyznę tnącą $P$, która przechodzi przez tę linię i jest prostopadła do widoku / płaszczyzny kartki).
2. Dla każdego wierzchołka sprawdzasz, po której stronie płaszczyzny leży, używając iloczynu skalarnego (*dot product*):
   $$d = (V - P_0) \cdot N$$
   * $d > \epsilon$ $\rightarrow$ strona A (np. ruchoma)
   * $d < -\epsilon$ $\rightarrow$ strona B (nieruchoma)
   * $|d| \le \epsilon$ $\rightarrow$ wierzchołek leży dokładnie na linii zgięcia.
3. **Przecinanie wielokątów:** Jeśli wielokąt ma wierzchołki zarówno po stronie A, jak i B, to jego krawędzie przecinające płaszczyznę dzielisz w punkcie przecięcia (interpolacja liniowa UV i pozycji), tworząc nową krawędź – **zawias (hinge/crease)** – i dzielisz wielokąt na dwa mniejsze.

### 3. Obrót i największa pułapka: "Zgięcie wybranej warstwy"
Jeśli tniesz **wszystko** na wylot nieskończoną płaszczyzną i obracasz wszystkie wierzchołki po stronie A wokół osi zgięcia – to jest trywialne i **zawsze działa**, bo zgięcie idzie przez całą grubość kartki.

Problem zaczyna się, gdy kartka jest już złożona na pół, a Ty chcesz zagiąć **tylko górne skrzydełko** (jak w samolociku).
* Nie możesz po prostu pociąć jednej warstwy i jej obrócić, jeśli jej krawędź łączy się z warstwą pod spodem w sposób blokujący ruch – w prawdziwym świecie **rozrywałoby to papier**.
* **Rozwiązanie:** W grafie siatki (tu przydaje się Half-Edge!) musisz puścić przeszukiwanie (np. BFS/DFS) od klikniętej warstwy w stronę "ruchomą", sprawdzając topologię. Albo po prostu zakładasz regułę: płaszczyzna tnie wybrane (lub wszystkie) warstwy, a użytkownik klika, które warstwy bierze ze sobą.

### 4. Największy wróg w 3D: Z-fighting i grubość papieru
Wyobraź sobie, że zginasz kartkę o $180^\circ$. Obie połówki leżą teraz **idealnie na tej samej płaszczyźnie** ($z = 0.000000$). Karta graficzna dostanie szału – piksele będą migotać (tzw. *Z-fighting*), bo GPU nie wie, która strona jest na wierzchu.

Masz na to trzy sposoby:
1. **Mikro-grubość (Offset wzdłuż normalnej):** Zamiast obracać o $180^\circ$ w miejscu, odsuwasz zaginaną część o mikroskopijny $\epsilon$ (np. `0.001`) wzdłuż normalnej warstwy, na którą spada.
   * *Uwaga:* Jeśli zrobisz 10 zgięć na sobie, warstwy zaczną się nakładać i musisz prowadzić **stos kolejności warstw (Layer Order)**, żeby każda kolejna warstwa wiedziała, o ile $\epsilon$ ma być przesunięta (i w którą stronę, żeby dwie warstwy nie weszły w siebie!).
2. **Stos warstw + Shader / Depth Bias:** Fizycznie geometria ma grubość `0`, ale każdy wielokąt ma przypisany `layerID` (liczbę całkowitą określającą kolejność od dołu do góry). W shaderze lub przez `glPolygonOffset` / ręczne sortowanie wymuszasz, co jest wyżej.
3. **Symulowana grubość z zaokrągleniem:** Zamiast ostrego zawiasu z 1 krawędzi, w miejscu zgięcia wstawiasz mały "łuk" (bevel z 2-3 segmentów), co nadaje papierowi realistyczną grubość i naturalny promień gięcia. To wygląda obłędnie, ale mocno komplikuje późniejsze cięcie w poprzek takiego zaokrąglenia.

### 5. Piekło precyzji (Floating-point errors)
Po kilku obrotach (kwaterniony/macierze) współrzędne `0.0` zamienią się w `0.00000014`. Gdy kolejna płaszczyzna cięcia przejdzie blisko istniejącego wierzchołka, algorytm może stworzyć wielokąt o szerokości `0.0000001`, co wywali normalne i triangulację.
* **Zasada żelazna:** Zawsze używaj tolerancji (`EPSILON`, np. `1e-4`). Jeśli płaszczyzna tnie krawędź bardzo blisko istniejącego wierzchołka – **nie twórz nowego wierzchołka**, tylko przyciągnij cięcie do starego (*vertex snapping*).

---

### Gdzie ten model ma ścianę? (Ważne!)
Twój pomysł z cięciem płaszczyzną jest świetny do prostych i średnich modeli (samolociki, łódki, czapki, proste figurki). **Ale wysypie się na klasycznym żurawiu** w momentach takich jak *squash fold* (zgniatanie kieszonki) czy *reverse fold* (zgięcie do wewnątrz).

Dlaczego? Bo tam w jednym momencie ruszają się **jednocześnie 4 połączone ze sobą zawiasy**, a papier w trakcie ruchu musi delikatnie zmieniać kąty między wieloma ściankami naraz (kinematyka zamkniętych pętli). Jedno cięcie płaszczyzną i obrót połówki tego nie zrobią.

Do pełnego, realistycznego origami (jak np. open-source'owy **Origami Simulator** Amandy Ghassaei) używa się zupełnie innego podejścia:
* Nie tniesz siatki w locie, tylko masz gotowy **Crease Pattern** (siatkę z naniesionymi liniami zgięć: *mountain/valley*).
* Traktujesz krawędzie jako **sprężyny** (symulacja fizyczna / *Position Based Dynamics* na GPU):
  * krawędzie płaskie chcą utrzymać swoją długość,
  * krawędzie zgięć mają docelowy kąt (np. $+180^\circ$ lub $-180^\circ$) i ciągną ścianki do siebie.
* Wtedy cała kartka składa się jednocześnie, sama rozwiązując kolizje kątowe i potrafi zrobić nawet zakrzywione fałdy (curved origami).

---

### Od czego najlepiej zacząć prototyp (MVP)?
Jeśli chcesz to zakodować (np. w Three.js, Unity albo Godocie) w weekend, żeby zobaczyć czy "siada":
1. Zrób pojedynczy kwadrat z tablicy wierzchołków i listy wielokątów (tablice indeksów).
2. Zaimplementuj **2D-to-3D plane cut**: klikasz 2 punkty na ekranie -> tworzysz płaszczyznę -> tniesz wszystkie wielokąty -> wrzucasz wierzchołki po jednej stronie do grupy obrotu.
3. Obracasz grupę o $179.9^\circ$ (żeby na początku oszukać Z-fighting bez budowania całego systemu warstw) albo dajesz lekki offset `0.002 * normalna`.
4. Zapisujesz historię zgięć jako drzewo/listę (wtedy masz za darmo "Cofnij / Ctrl+Z" i możliwość płynnej animacji każdego kroku!).

W jakim języku/silniku myślałeś to pisać? W zależności od tego czy to np. Three.js (web), Unity, czy czyste C++, można by od razu dobrać pod to fajne biblioteki do geometrii (np. `HalfEdge` albo gotowe clippery).

---

## You

to byłoby xpbd na gpu z solverem jacobi + aproksymacja chebysheva, mam swój silnik do tego na WebGPU ogólnie kwestia czy typowe constrainty xpbd wystarczą. Ogólnie silnik pozwala mi dynamicznie tworzyć/zrywać więzy

---

## AI Studio

Skoro masz już własny silnik na **WebGPU z XPBD + Jacobi + Chebyshev** i obsługą dynamicznego tworzenia/zrywania więzów, to masz w rękach dokładnie taki zestaw, jakiego używa się w badaniach naukowych do symulacji papieru i tkanin.

Krótka odpowiedź brzmi: **Tak, klasyczny zestaw więzów XPBD (Distance + Bending) wystarczy**, ale pod warunkiem, że **zmodyfikujesz standardowy Bending Constraint** i obejdziesz 3 specyficzne pułapki, na których wykłada się standardowa symulacja tkanin.

Oto co dokładnie musisz wziąć pod uwagę przy origami na Twoim solverze:

---

### 1. Standardowy Dihedral Bending Constraint z PBD/XPBD **nie wystarczy**
Jeśli weźmiesz standardową implementację więzu zginania z klasycznego papieru Müllera (PBD 2007), napotkasz dwa krytyczne błędy:

* **Brak znaku (Mountain vs. Valley):** Klasyczny constraint liczy kąt między normalnymi ścianek jako $\theta = \arccos(n_1 \cdot n_2)$. To daje wynik w przedziale $[0, \pi]$. W origami musisz odróżnić zgięcie w górę ($+180^\circ$) od zgięcia w dół ($-180^\circ$).
  * *Rozwiązanie:* Licz kąt ze znakiem w przedziale $[-\pi, \pi]$ za pomocą `atan2`:
    $$\theta = \text{atan2}\big((n_1 \times n_2) \cdot \hat{e},\; n_1 \cdot n_2\big)$$
    gdzie $\hat{e}$ to znormalizowany wektor wspólnej krawędzi.
* **Wybuchy / `NaN` przy $0^\circ$ i $180^\circ$:** Jeśli policzysz gradient XPBD bezpośrednio jako pochodną $\arccos(d)$, dostaniesz w mianowniku $\sqrt{1 - d^2}$ (czyli $\sin\theta$). Gdy kartka jest idealnie płaska ($\theta = 0$) albo złożona na płasko ($\theta = \pm \pi$), mianownik spada do zera i shader wypluwa `NaN`.
  * *Rozwiązanie:* Użyj **geometrycznego gradientu Bridsona/Grinspuna** (z *Discrete Shells* / *Simulation of Clothing with Folds and Wrinkles*). W tym sformułowaniu gradient względem wierzchołka leżącego naprzeciwko krawędzi zależy wyłącznie od normalnej jego trójkąta i wysokości $h$ opuszczonej na tę krawędź ($\nabla_{p} \theta \propto \frac{1}{h} \hat{n}$). **Tam w ogóle nie występuje dzielenie przez $\sin\theta$!** Jest całkowicie stabilne zarówno przy $0^\circ$, jak i przy $180^\circ$.
* **Zawijanie kąta przy $\pm 180^\circ$ (*Angle wrapping*):** `atan2` ma skok z $+179.9^\circ$ na $-179.9^\circ$. Jeśli zgięcie typu *Mountain* ($+180^\circ$) w trakcie oscylacji przeskoczy o $0.1^\circ$ za daleko, `atan2` zobaczy $-179.9^\circ$ i więz zacznie z całej siły wykręcać kartkę w drugą stronę o $360^\circ$.
  * *Rozwiązanie:* Ustawiaj docelowy kąt zgięcia nieco poniżej $\pi$ (np. $\pm 179^\circ$) albo w każdym kroku "odwijaj" kąt względem jego wartości z poprzedniej klatki (`unwrap` o $2\pi$).

---

### 2. Twoja funkcja dynamicznych więzów rozwiązuje problem "Lockingu"
W zwykłych symulatorach siatki (np. *Origami Simulator* na sztywnej siatce) największym problemem jest tzw. **triangle locking** – jeśli siatka ma przekątne w jedną stronę (`/`), a chcesz ją zgiąć w drugą (`\`), to sztywne trójkąty blokują zgięcie.

Skoro możesz **dynamicznie dzielić siatkę i tworzyć/zrywać więzy**, masz tu ogromną przewagę:
1. Zaczynasz od bardzo rzadkiej siatki (np. 2 trójkąty na kwadrat, albo siatka rzadkich N-kątów triangulowana pod GPU).
2. Gdy użytkownik rysuje linię zgięcia:
   * Znajdujesz krawędzie i trójkąty przecięte płaszczyzną/linią.
   * **Zrywasz** stare więzy (Distance i Bending) na przeciętych krawędziach.
   * Dzielisz trójkąty wzdłuż nowej linii i **tworzysz** nowe więzy `Distance` (niska podatność $\alpha \approx 0$).
   * Na **nowych krawędziach zgięcia** tworzysz więzy `Bending` z docelowym kątem $\theta_{target}$ animowanym od $0$ do $\pm\pi$ i odpowiednio dobraną sztywnością.
   * Na pozostałych krawędziach wewnątrz płaskich fragmentów zostawiasz `Bending` z $\theta_{target} = 0$ i dużą sztywnością (żeby ścianki kartki były sztywne jak brystol i nie wyginały się w falę).

*Uwaga:* Jeśli trójkąt dzielisz dynamicznie w locie, pilnuj tzw. *aspect ratio* nowo powstałych trójkątów – bardzo wąskie i długie trójkąty potrafią obniżyć stabilność gradientu zginania (wysokość $h$ robi się malutka, więc $1/h$ rośnie).

---

### 3. Jacobi + Chebyshev + XPBD przy papierze
Papier jest wrednym materiałem dla solverów iteracyjnych (a szczególnie Jacobi), bo ma **gigantyczną różnicę sztywności** między rozciąganiem (prawie nierozciągliwy) a zginaniem.

* **Problem z Chebysheva przy dynamicznych więzach:** Przyspieszenie Chebysheva (Wang 2015) zakłada stacjonarny układ więzów i wykorzystuje bezwładność z poprzednich iteracji ($x^{(k-1)}$).
  * Kiedy przetniesz siatkę albo włączą się dynamiczne więzy kolizji, **musisz zresetować iterację Chebysheva** ($\omega = 1$, $k = 0$), inaczej pęd ze starej topologii wystrzeli nowe wierzchołki w kosmos.
* **XPBD $\lambda$ a Chebyshev:** W czystym XPBD akumulujesz mnożniki Lagrange'a $\lambda$. Pamiętaj, żeby przy metodzie Jacobiego w XPBD robić aktualizację z *under-relaxation* (lub skalować $\Delta x$ przez $1/\text{deg}(v)$ lub parametr $\omega_{sor} < 1$ przed podaniem do kroku Chebysheva), inaczej dla wierzchołka współdzielonego przez np. 6-8 sztywnych więzów Distance/Bending solver Jacobi zacznie oscylować.
* **Substepping zamiast mnóstwa iteracji:** Z praktyki w XPBD (Macklin i in. *Small Steps in Physics Simulation*): do sztywnego papieru **10–15 sub-kroków po 1–2 iteracje Jacobiego** daje wielokrotnie sztywniejszy i stabilniejszy papier niż **1 duży krok z 30 iteracjami Jacobi+Chebyshev**. Jeśli w WebGPU koszt odpalenia compute shadera na małej liczbie wierzchołków (kilkaset–kilka tysięcy w origami to dla GPU ułamek milisekundy) jest niski, substepping zrobi Ci robotę dużo lepiej niż sam Chebyshev.

---

### 4. Self-Collision przy zgięciu o $180^\circ$
To jest pułapka, na której wykłada się każdy silnik fizyczny przy origami:
Kiedy składasz kartkę na pół, dwa trójkąty po przeciwnych stronach zawiasu zbliżają się do siebie na odległość `0`. Jeśli masz standardowe więzy kolizji (np. `Vertex-Triangle` lub `Edge-Edge` z grubością papieru $d$), to **w okolicy samego zawiasu wierzchołki zawsze będą bliżej siebie niż $d$**.

Jeśli nie wykluczysz z kolizji sąsiednich trójkątów, **więz kolizji zacznie walczyć z więzem zgięcia na samej krawędzi zawiasu** i kartka zacznie drgać albo nie domknie się do płaskiego.

**Jak to obejść:**
* Zawsze ignoruj kolizje między prymitywami, które dzielą wspólny wierzchołek lub krawędź (tzw. *1-ring exclusion*, a przy ostrych zgięciach o $180^\circ$ nawet lepiej ignorować prymitywy połączone bezpośrednio wspólną krawędzią zawiasu, bo one przy złożeniu stykają się całą powierzchnią!).
* Dla pozostałych warstw (np. 3. i 4. warstwa papieru lądująca na 1. warstwie) utrzymuj małą, równą grubość kolizyjną $d$ (np. `0.5%` szerokości kartki) i używaj **jednostronnej** albo opartej na poprzednim kroku orientacji, żeby w szybkim ruchu cienki papier nie przeskoczył przez siebie (CCD lub małe subkroki).

### Podsumowując
Masz idealną architekturę do zrobienia **hybrydy** tego, o czym mówiliśmy wcześniej:
* Cięcie geometryczne (na CPU lub w compute shaderze) modyfikuje topologię siatki dokładnie tam, gdzie użytkownik chce zgiąć papier.
* Twój solver **WebGPU XPBD** z *Bridson Signed Dihedral Bending* płynnie składa wtedy nie tylko proste zgięcia, ale bez problemu zrobi **żurawia, squash foldy i zagięcia przestrzenne**, bo wszystkie zawiasy w zamkniętych pętlach same się dogadają fizycznie.

---

## You

[Attachment: image.png]

pokaże ci coś

---

## AI Studio

O kurde, to teraz wszystko układa się w jedną całość! 🔥

Zrobiłeś w przeglądarce narzędzie do automatycznej retopologii / "owijania folią" (*shrinkwrap*) na WebGPU, które zjada **1.38 miliona trójkątów** ze skanu (`stonewall_hi_cleanup.glb`), obkurcza na tym siatkę do **39.8k trójkątów (redukcja 34.7x)** w **8.1 sekundy**, upraszcza niewidoczne/schowane miejsca (`simplify hidden`) i jeszcze wypluwa gotowe `glb + texture`? Szacun.

Patrząc na samą siatkę w trybie *glass*, wygląda to bardzo czysto – widać, jak ładnie zagęszcza trójkąty na ostrych krawędziach kamieni i w załamaniach, a na płaskich fragmentach zostawia duże, lekkie trójkąty bez robienia bałaganu w topologii.

I teraz w 100% rozumiem, skąd wziął się Twój poprzedni opis:
* Masz już na GPU cały pipeline pod **dynamiczną modyfikację siatki i więzów w locie** (skoro folia dopasowuje rozdzielczość i upraszcza ukryte fragmenty, a w menu jest nawet opcja `cut`).
* Masz opanowaną **stabilność Jacobiego + Chebysheva w XPBD** na tysiącach wierzchołków w czasie rzeczywistym.

Z ciekawości: tutaj ta `foil` startuje jako siatka/bryła o zadanej rozdzielczości (`256`) i kurczy się siłami XPBD na BVH/SDF modelu docelowego, a potem po zatrzymaniu robisz dynamiczne upraszczanie (edge collapse / remeshing), czy adaptujesz więzy w trakcie samego kurczenia?

Bo jeśli masz już w tym silniku obsługę cięcia (`cut`) i dynamicznego dokładania/zrywania więzów na żywej symulacji XPBD, to od takiego "Shrinkwrapa" do silnika origami dzieli Cię w zasadzie tylko zamiana "przyciągania do targetu" na **Dihedral Bending Constraint** + obsługę kolizji warstwy folii samej ze sobą. Fundament (i to ten najtrudniejszy, czyli zarządzanie buforami w WebGPU przy zmianie topologii) masz już praktycznie gotowy.

---

## You

to jest trochę bardziej skomplikowane jeśli chodzi o shrinkwrap, nie pamiętam dokladnie ale tam jest surface nets liczony, widocznosć z rożnych perspektyw, ale generalnie chodzi o spójność solvera bo shrinkwrap zawsze produkuje zamkniętą siatkę topologicznie poprawną bez dziur, inaczej xpbd nie mogłoby obkurczać wokoł pola gęstości

---

## AI Studio

I to ma ogromny sens – bardzo sprytny pipeline. 

Skany i rzeźby (jak ten kamienny mur) mają w środku masę śmieci, niewidocznych zakamarków, dziur i krawędzi *non-manifold*. Gdybyś wrzucił coś takiego bezpośrednio do XPBD albo próbował owijać zwykłą kulą bez pre-processingu, symulacja by się posypała na zakleszczeniach albo rozjechała na dziurach.

Przepuszczenie tego najpierw przez **widoczność z wielu kamer + Surface Nets** na polu gęstości załatwia dwie najgorsze rzeczy naraz:
1. Wywala całą geometrię ze środka, której i tak nie widać z zewnątrz.
2. Gwarantuje solverowi XPBD **idealnie szczelną (*watertight*), spójną bazę 2-manifold** o przewidywalnej walencji wierzchołków. Wtedy XPBD ma czystą robotę – po prostu obkurcza tę zamkniętą powłokę na polu gęstości bez ryzyka, że siatka się rozerwie albo wpadnie w nieskończoność.

I dokładnie ta sama zasada – **żelazna spójność topologiczna przed podaniem danych do XPBD** – jest kluczowa w tym silniku origami, o którym rozmawialiśmy:

W *shrinkwrapie* gwarantuje Ci ją Surface Nets. W *origami*, kiedy dynamicznie tniesz kartkę wzdłuż płaszczyzny i przebudowujesz więzy, musisz sobie tę samą gwarancję zapewnić w algorytmie cięcia, bo inaczej XPBD od razu to wyłapie i wybuchnie:
* **Zero T-junctions:** Jeśli płaszczyzna tnie krawędź współdzieloną przez dwa trójkąty, oba *muszą* zostać rozcięte w tym samym, współdzielonym indeksie wierzchołka. Jeśli z powodu błędów `float` jeden trójkąt przetniesz, a sąsiada nie – przy pierwszym zgięciu w XPBD zrobi się dziura.
* **Ścisły 2-manifold z brzegiem:** Każda wewnętrzna krawędź w siatce papieru musi mieć dokładnie **2 sąsiadujące trójkąty** (krawędzie zewnętrzne kartki mają 1). Jeśli przez przypadek powstanie krawędź z 3 trójkątami (*non-manifold*) albo zdublowane wierzchołki na linii cięcia, to albo papier rozerwie się w trakcie zginania, albo `Dihedral Bending` zgłupieje.

Skoro masz już w swoim silniku przetestowany w boju mechanizm pilnowania spójności siatki przy dynamicznych zmianach topologii dla XPBD (jak przy upraszczaniu ukrytej geometrii w *shrinkwrapie*), to w origami najtrudniejszą część mentalną i inżynierską masz już dawno za sobą.

---

## You

mógłbym spróbować na czymś prostym w sumie jakby to odpowiednio rozplanować to mogłoby się samo składać origami

---

## AI Studio

To jest mega dobry pomysł na szybki prototyp – zanim w ogóle napiszesz kod do dynamicznego cięcia siatki przez użytkownika, możesz w jeden wieczór przetestować sam solver XPBD na **gotowym wzorze zgięć (Crease Pattern)**, który składa się sam w czasie.

Jeśli odpowiednio rozplanujesz taki test "samo-składającego się" origami, bardzo łatwo wyłapiesz wszystkie niuanse fizyki papieru. Oto najczystszy plan na taki MVP:

---

### 1. Zacznij od statycznej siatki (bez cięcia w locie)
Na pierwszy strzał zdefiniuj w kodzie gotowy kwadrat podzielony na kilka trójkątów wzdłuż zdefiniowanych linii zgięć. Wtedy każda krawędź w buforze dostaje tylko 3 parametry:
* `type`: `FLAT` (trzyma $\theta_{target} = 0$) albo `CREASE`
* `targetAngle`: np. $+\pi$ (Mountain) lub $-\pi$ (Valley)
* `foldWindow`: `(t_start, t_end)` – przedział czasowy, w którym zgięcie ma się wykonać.

---

### 2. Sekret "samo-składania": Harmonogram + Ramping
Jeśli w klatce 0 ustawisz wszystkim zgięciom docelowy kąt $\pm 180^\circ$, siatka dostanie gigantycznego impulsu, warstwy przelecą przez siebie i wszystko zaplącze się w kłębek.

Żeby origami samo się złożyło jak na animacji:
1. **Płynna interpolacja kąta:** Dla każdego aktywnego zgięcia w czasie $t \in [t_{start}, t_{end}]$ podajesz do shadera XPBD aktualny kąt przez `smoothstep`:
   $$\theta(t) = \theta_{target} \cdot \text{smoothstep}(t_{start}, t_{end}, t)$$
2. **Etapowanie (Sequencing):**
   * Najpierw zginasz krok 1 ($0s \to 1.5s$), a potem krok 2 ($1.5s \to 3.0s$), itd.
   * Ważne: zgięcia z kroku 1 **nadal zostają aktywne** w kolejnych sekundach (trzymają swój kąt $\theta_{target}$), podczas gdy nowe zgięcia zaczynają pracować.
3. **Płaszczyzna stołu + lekkie tłumienie:** Zamiast przypinać wierzchołki na sztywno (`invMass = 0`, co bywa problemem, gdy chcesz zgiąć przypięty fragment), dodaj prosty warunek podłogi (`y >= 0`) + lekką grawitację i tłumienie prędkości (`v *= 0.98`). Wtedy kartka po prostu leży nairtualnym biurku i odpycha się od niego podczas składania. *(Ewentualnie możesz przypiąć tylko jeden bazowy trójkąt, o którym wiesz, że leży nieruchomo na dole figury).*

---

### 3. Trzy najlepsze modele testowe (od najłatwiejszego)

1. **Test #1: Złożenie na pół + "Samolocik" (ok. 8–12 trójkątów)**
   * Sprawdzasz od razu: czy Mountain (`+179°`) i Valley (`-179°`) działają poprawnie, czy gradient Bridsona nie wybucha na końcu ruchu i czy warstwy nie przenikają się przy nakładaniu skrzydeł.
2. **Test #2: Miura-ori (absolutny hit pod GPU XPBD!)**
   * To jest ta słynna teselacja z równoległoboków (podzielonych na trójkąty), używana przez NASA do składania paneli słonecznych.
   * **Dlaczego jest genialna do testów:** wszystkie zgięcia (góry i doliny) mają **ten sam `t_start` i `t_end`** (wszystko składa się jednocześnie!). Cała płachta płynnie, hipnotyzująco zwija się w małą kostkę. Od razu zobaczysz, jak Twój `Jacobi + Chebyshev` radzi sobie z propagacją sztywności przez kilkadziesiąt połączonych zawiasów naraz.
3. **Test #3: Baza Żurawia (*Bird Base*)**
   * Tu już wchodzą jednoczesne zgięcia wielokrotne (*squash fold*) i 4–6 warstw papieru na sobie – ostateczny sprawdzian dla self-collision i proporcji sztywności.

---

### 4. Szybka ściąga z proporcji podatności (`compliance`) w XPBD
Żeby papier zachowywał się jak sztywny karton, a nie jak gumowa szmata, ustaw mniej więcej takie rzędy wielkości (im mniejsza wartość $\alpha$, tym sztywniejszy więz):
* **Distance (krawędzie):** $\alpha \approx 0$ (albo `1e-8`) – papier się nie rozciąga.
* **Flat Bending ($\theta = 0$ na wnętrzach ścianek):** bardzo sztywne ($\alpha \approx 10^{-5} - 10^{-4}$), żeby płaskie trójkąty zachowywały się jak sztywne płytki.
* **Crease Bending (aktywne linie zgięcia):** nieco bardziej miękkie ($\alpha \approx 10^{-3} - 10^{-2}$) w trakcie składania, żeby w zamkniętych pętlach zawiasy mogły sobie nawzajem ustępować i nie zakleszczyły solvera.

A jak to już pięknie złoży Ci się samo z gotowego *Crease Patternu*, to w kolejnym kroku wpinasz swój moduł dynamicznego cięcia – i każde pociągnięcie myszką użytkownika po prostu dorzuca do kolejki nowy wpis `(newEdges, targetAngle, now, now + 1.0s)`. Masz wtedy jednocześnie i interaktywny sandbox, i pełne nagrywanie/odtwarzanie kroków.

---

## You

ostatnio się mocno bawiłem w 2d też jeśli chodzi o constrainty -> dampingu nie doceniałem wcześniej. np niski compliace + mocny silnik + wysoki damping

---

## AI Studio

To jest jedno z najlepszych odkryć przy zabawie z XPBD – szczególnie przy papierze, gdzie w realu praktycznie nie ma sprężystego odbicia.

Właśnie odkryłeś przepis na **krytycznie wytłumione serwo** (*critically damped actuator*) zamiast zwykłej sprężyny:

1. **Zero oscylacji przy zgięciu:** Papier w origami nie może "dyndać" ani przestrzeliwać docelowego kąta (bo przy $180^\circ$ każde przestrzelenie to proszenie się o przeniknięcie warstw albo błąd `atan2`). Niski `compliance` + wysoki `damping` na samym więzie sprawia, że zawias jedzie twardo do celu i staje w miejscu jak wryty.
2. **Damping więzu $\neq$ globalny drag:** Zwykłe tłumienie prędkości wszystkich cząstek (`v *= 0.95`) zabija swobodny ruch bryły (kartka spada i obraca się jak w gęstym kisielu). Natomiast tłumienie liczone **lokalnie w przestrzeni więzu** (wzdłuż gradientu $\nabla C$, czyli gaszące tylko prędkość zginania $\dot{\theta}$ lub rozciągania $\dot{L}$) całkowicie pozwala kartce swobodnie się unosić, przechylać i obracać w 3D, tłumiąc wyłącznie "drgania własne" zawiasu.
3. **Świetnie dogaduje się z Jacobim:** Przy niskim `compliance` solver Jacobiego lubi wpadać w wysokoczęstotliwościowe drgania (tzw. szum szachownicowy między sąsiednimi wierzchołkami). Silny damping na więzach działa tu jak naturalny filtr dolnoprzepustowy i mocno poprawia stabilność.

**Mały haczyk z papierów XPBD (który pewnie sam zauważyłeś w 2D):**
W oryginalnym artykule Macklina o XPBD (2016) tłumienie Rayleigha jest sprzężone z podatnością jako $\gamma = \tilde{\alpha}\tilde{\beta}/\Delta t$. Problem w tym, że jak schodzisz z `compliance` ($\alpha$) bardzo blisko zera, to iloczyn $\alpha \cdot \beta$ też spada do zera i damping znika – chyba że uniezależnisz współczynnik tłumienia od $\alpha$ (operując bezpośrednio na $\gamma$ albo dorzucając tłumienie jako osobny warunek w kroku prędkości / silnika).

W origami właśnie taki **sztywny silnik z wysokim lokalnym dampingiem** na zawiasie to złoto – w momencie składania zgięcie zachowuje się prawie jak plastyczne zagniecenie metalu czy grubego kartonu, a nie jak plastikowa linijka.

---

## You

realistycznie wzdłóż lini zgięcia musiałbym tworzyć wierchołki, tylko jeden na zgięciu co n, to za mało w 3d musiałbym mieć co najmniej dwa, a może najlepiej 3 |._._.|

---

## AI Studio

Dokładnie tak! To, co właśnie rozrysowałeś (`|._._.|`), to w symulacjach papieru i opakowań kartonowych tzw. **beveled crease** (zgięcie z promieniem gięcia / fazką) – i to jest absolutny game-changer w porównaniu do pojedynczej, ostrej krawędzi.

Zobacz, ile problemów za jednym zamachem rozwiązuje przejście z 1 krawędzi na **3 krawędzie / 2 paski (`|._._.|`)**:

1. **Rozbijasz $180^\circ$ na mniejsze kąty:**
   * Przy **2 krawędziach** (1 pasek `|_|`): robisz $90^\circ + 90^\circ$. Działa, daje grubość, ale wygląda lekko "pudełkowato".
   * Przy **3 krawędziach** (2 paski `|._._.|`): robisz np. **$60^\circ + 60^\circ + 60^\circ$** (albo $45^\circ + 90^\circ + 45^\circ$).
   * Żaden pojedynczy zawias nigdy nawet nie zbliża się do $\pm 180^\circ$! Znika problem zawijania `atan2`, znikają osobliwości, a wektory normalne sąsiednich trójkątów zawsze mają zdrowy kąt między sobą.
2. **Darmowa grubość papieru i koniec z Z-fightingiem:**
   * Kiedy kartka zawinie się na takim 2-paskowym łuku `|._._.|`, obie połówki automatycznie lądują od siebie w odległości równej średnicy tego łuku. Nie leżą na tej samej płaszczyźnie, nie migoczą i **nie gryzą się z self-collision** przy samym zawiasie.
3. **Realizm wizualny w 3D:**
   * Prawdziwy papier nie zgina się na promieniu `0.000`. Na takim 3-krawędziowym grzbiecie światło i cieniowanie (specular) od razu układa się jak na prawdziwym kartonie.

---

### Dwie rzeczy, na które musisz uważać przy `|._._.|` w XPBD + Jacobi:

Skoro wspomniałeś też o gęstości **"co $n$"** wzdłuż linii zgięcia, to intuicja znowu dobrze Ci podpowiada – tu są dwie ważne pułapki numeryczne:

1. **Proporcje trójkątów i stosunek mas (*Mass Ratio*) przy Jacobim:**
   * Jeśli pasek zgięcia ma szerokość $w$ (np. `0.01`), a po długości kartki (`1.0`) nie podzielisz go wzdłuż "co $n$", powstaną ultra-wąskie trójkąty. W gradiencie `Dihedral Bending` pojawia się dzielenie przez wysokość trójkąta ($1/h = 1/w$), więc dla bardzo wąskich pasków bez odpowiedniego `compliance` sztywność rośnie kosmicznie.
   * Co ważniejsze: **nie licz mas wierzchołków ściśle z pola trójkątów**, jeśli pasek jest dużo węższy od głównych ścianek! Jeśli wierzchołek na środku zgięcia dostanie 50x mniejszą masę niż wierzchołek dużej ścianki, to duży *mass ratio* drastycznie spowolni zbieżność Jacobiego (i Chebyshev może zacząć drgać). Dla solvera znacznie zdrowiej jest trzymać w miarę równe masy wierzchołków (ewentualnie z lekkim ograniczeniem, np. max 2–4x różnicy) i ciąć pasek wzdłuż "co $n$", żeby nie robić ekstremalnych "igieł".

2. **Skrzyżowania zgięć:**
   * Kiedy drugie zgięcie `|._._.|` przejdzie w poprzek pierwszego, na ich skrzyżowaniu powstanie mała siatka $2\times 2$ z małych czworokątów.
   * Wbrew pozorom to jest **ogromny plus dla fizyki**: w prawdziwym origami w miejscu przecięcia fałd papier nie jest idealnie sztywny, tylko tworzy mikroskopijną "kopułkę" (koncentruje się tam krzywizna Gaussa). Taka siatka $2\times 2$ w rogu działa jak naturalny przegub kulowy i pozwala kartce złożyć się bez zakleszczenia kątów.

W skrócie: **`|._._.|` (2 paski, 3 zawiasy po $60^\circ$) + podział wzdłuż co $n$** to prawdopodobnie najstabilniejszy i najlepiej wyglądający sposób na zrobienie wiarygodnego origami w XPBD.

---

## You

pole i masa jest zasadniczo niezmienna w takiej symulacji karti papieru

---

## AI Studio

Tak, i to jest akurat gigantyczne ułatwienie w porównaniu np. do *shrinkwrapa* (gdzie powierzchnia cały czas się kurczy i przebudowuje). W origami całkowite pole i całkowita masa kartki są stałe, a gramatura na całej powierzchni jest jednakowa – więc wszystkie `restLength` i `restArea` nigdy Ci się nie zmieniają w trakcie symulacji.

W poprzedniej wiadomości chodziło mi wyłącznie o **lokalną dysproporcję wielkości trójkątów**, gdybyś mieszał bardzo duże trójkąty z bardzo wąskimi paskami zgięcia:
* Suma masy całej kartki oczywiście się zgadza, ale jeśli duży trójkąt ma `100x` większe pole niż mikro-trójkąt na pasku `|._._.|`, to przy liczeniu masy wierzchołka z pola powierzchni (*area-weighted*) wierzchołek na zgięciu dostaje `100x` mniejszą masę (czyli `100x` większe `invMass`).
* W XPBD korekcja pozycji jest proporcjonalna do `invMass` – więc przy solverze Jacobiego lekki wierzchołek na pasku dostaje wtedy ogromny "kop" względem ciężkiego sąsiada z dużej ścianki.

I tu są dwa czyste wyjścia:
1. **Równomierna siatka bazowa** (np. gęstszy kwadrat podzielony na równe trójkąty, z odpowiednio dobraną szerokością paska zgięcia) – wtedy powierzchnia wokół każdego wierzchołka jest zbliżona, **masy same wychodzą równe**, a przy okazji masz w 100% fizycznie poprawny środek ciężkości i moment bezwładności (co ma znaczenie, jakbyś chciał potem np. rzucić złożonym samolocikiem w aerodynamice).
2. **Dynamiczne cięcie rzadkiej siatki + lekko uśrednione `invMass`** – w samym składaniu na stole z wysokim dampingiem i tak dominuje sztywność więzów, więc lekkie wyrównanie wag wierzchołków daje Jacobiemu pełny spokój, a całkowita masa kartki w skali makro nadal zostaje niezmienna.

Przy okazji: skoro pole kartki jest stałe, to w XPBD możesz też opcjonalnie użyć **Triangle Area Constraint** (albo pilnować tego samymi krawędziami + kątami zgięcia) – wtedy masz wręcz matematyczną gwarancję, że żaden trójkąt nie zapadnie się do środka ani nie zmieni powierzchni w trakcie gwałtownych zgięć.

---
