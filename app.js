(function(){
  "use strict";
  /* Reviews is a page of its own now. Beyond the Blurb keeps your shelf
     and shows the newest review as a taste of the rest; the whole wall
     lives at #reviews, which is where that taste links to.

     The FAQ has been taken off the site, so #faq no longer points at
     anything. It stays in ALIAS rather than 404-ing, because the
     address was linked to while it existed. */
  var PAGES=["home","blurb","reviews","recs","join","me","user","welcome"];
  /* signin is the join page with the other form showing: this gets you to
     the page, and the auth code flips the form on the same hashchange. */
  var ALIAS={reads:"recs", faq:"home", signin:"join"};
  var ONHOME={};                          /* hash -> id of a section inside home */

  function show(name,navKey){
    if(PAGES.indexOf(name)<0) name="home";
    PAGES.forEach(function(p){
      var el=document.getElementById("p-"+p);
      if(el) el.hidden = (p!==name);
    });
    document.querySelectorAll("[data-nav]").forEach(function(a){
      if(a.getAttribute("data-nav")===(navKey||name)) a.setAttribute("aria-current","page");
      else a.removeAttribute("aria-current");
    });
  }
  /* The one address with something after it. Everything else is a flat
     name, so rather than a router this is a single prefix test. */
  function route(smooth){
    var h=(location.hash||"#home").replace(/^#/,"");

    if(h.indexOf("u/")===0){
      /* Showing the page is this function's whole job. Filling it needs
         the shelves, which live in the other half of this file and are
         not in scope here -- that half listens for the same hashchange
         and paints. */
      show("user","user");
      window.scrollTo(0,0);
      return;
    }

    var section=ONHOME[h];
    var name=section?"home":(ALIAS[h]||h);
    show(name, section?h:name);
    var el=section && document.getElementById(section);
    if(el) el.scrollIntoView({behavior:smooth?"smooth":"auto",block:"start"});
    else window.scrollTo(0,0);
  }
  route(false);
  window.addEventListener("hashchange",function(){ route(true); });

  /* ---------- the month's book, at a glance ----------
     The clamp is laid on here rather than in the markup, and the
     button is revealed here rather than shipped visible. With no
     JavaScript the whole summary simply shows and there is no button
     to press -- which is the right failure, since the text was never
     the problem. */
  (function(){
    var txt = document.getElementById("sulatext"),
        btn = document.getElementById("sulamore");
    if(!txt || !btn) return;
    txt.classList.add("clamp");
    /* Nothing to open if it already fits -- a "Read more" that reveals
       nothing is worse than no button. */
    if(txt.scrollHeight <= txt.clientHeight + 2){ txt.classList.remove("clamp"); return; }
    btn.hidden = false;
    btn.addEventListener("click", function(){
      var open = txt.classList.toggle("clamp");
      btn.textContent = open ? "Read more" : "Read less";
    });
  })();

})();

/* ====================================================================
   Beyond the Blurb — member shelves, stored in the artifact's own db.
   Identity is the viewer's Claude sign-in; there is no password here.
   One document per member at reviews/<their id>, holding their chosen
   shelf name and their reviews. Everyone reads all of them; each member
   writes only their own; the club's owner can tidy up.
   ==================================================================== */
(function(){
  "use strict";
  var box=document.getElementById("reviews");
  if(!box) return;

  var $=function(id){ return document.getElementById(id); };
  var loadEl=$("shelfload"), guestEl=$("shelfguest"), guestText=$("guesttext"),
      acctForm=$("acctform"), acctMsg=$("acctmsg"), acctBtn=$("acctbtn"), aName=$("aname"), aUser=$("ausername"),
      acctCta=$("acctcta"),
      acctText=$("accttext"), composer=$("composer"), revForm=$("revform"), revMsg=$("revmsg"),
      vSubmit=$("vsubmit"), vTitle=$("vtitle"), vAuthor=$("vauthor"), vBody=$("vbody"),
      starsEl=$("stars"), revNote=$("revnote"), revCount=$("revcount"),
      revEmpty=$("revempty"), meName=$("mename"), meCount=$("mecount"), meAv=$("meav");

  var db=null, user=null, uid=null, canWrite=null, amOwner=false;
  var rows=[], mine=null, stars=0, busy=false, ready=false, editingName=false;
  var MAX_PER_SHELF=60;

  /* ---------- star picker ---------- */
  var starBtns=[];
  for(var i=1;i<=5;i++) (function(n){
    var b=document.createElement("button");
    b.type="button"; b.className="star"; b.setAttribute("role","radio");
    b.setAttribute("aria-checked","false");
    b.setAttribute("aria-label",n+" out of 5");
    b.setAttribute("data-on","0");
    b.textContent="★";
    /* Which half was pressed decides whether it is n or n-0.5. A
       keyboard press has no coordinates -- detail is 0 -- and gives the
       whole star, because there is no left half of a Return key. */
    b.addEventListener("click",function(ev){
      var whole = true;
      if (ev.detail > 0) {
        var r = b.getBoundingClientRect();
        whole = (ev.clientX - r.left) > r.width / 2;
      }
      setStars(whole ? n : n - 0.5);
    });
    starsEl.appendChild(b); starBtns.push(b);
  })(i);

  function setStars(n){
    stars=n;
    starBtns.forEach(function(b,idx){
      /* idx is 0-based, so star idx covers the range (idx, idx+1]. */
      var state = n >= idx + 1 ? "1" : (n >= idx + 0.5 ? "half" : "0");
      b.setAttribute("data-on", state);
      b.setAttribute("aria-checked", state !== "0" && n < idx + 1.5 ? "true" : "false");
    });
    var lab = $("starlabel");
    if (lab) lab.textContent = n ? "Rate it \u2014 " + ratingWords(n) : "Rate it";
  }

  function ratingWords(n){
    return (Math.round(n * 2) / 2) + " out of 5";
  }

  /* Five outlines with filled ones laid over them, so a half is a
     clipped star rather than a character the font may not have. */
  function fillRating(el, value){
    var n = Math.max(0, Math.min(5, parseFloat(value) || 0));
    n = Math.round(n * 2) / 2;
    el.textContent = "";
    for (var k = 0; k < 5; k++) {
      var sp = document.createElement("span");
      sp.className = "s" + (n >= k + 1 ? " full" : (n >= k + 0.5 ? " half" : ""));
      el.appendChild(sp);
    }
    el.setAttribute("aria-label", ratingWords(n));
    return el;
  }


  /* ---------- the profile page ----------
     Beyond the Blurb is everybody's shelves; this is only yours, plus the
     few facts about the account. It reads the same `mine` row the rest of
     this file uses, so it is always in step with what was just written. */
  /* ================= FOLLOWING =================
     Who follows whom is one small table, and the whole club's worth of
     it is a few hundred bytes -- so it is fetched in one go and counted
     here rather than asking the database a question per member.

     The wall already holds every shelf in `rows`, so "reviews by people
     I follow" needs no further query at all: it is a filter over what is
     on the page. That stops being true at a few thousand members, and
     the fix then is a query with an `in` list -- but building that now
     would be inventing a problem. */

  var following  = {};     /* followee uid -> true, for me */
  var followers  = {};     /* uid -> how many people follow them */
  var followedBy = {};     /* uid -> [ids of the people who follow them] */

  /* Agreeing with a review. Keyed by the review's own id -- the one the
     client wrote into the shelf item -- because a review is an object
     inside shelves.items and has no row of its own to key on.
     likesOn stays false until review_likes actually answers, so a site
     whose migration has not been run yet simply shows no thumbs
     rather than a button that fails every time it is pressed. */
  var likes   = {};        /* review id -> how many people agree */
  var iAgree  = {};        /* review id -> true, when I am one of them */
  var likesOn = false;

  /* Built into fresh locals and swapped in at the end, never mutated in
     place.

     The previous version emptied the three maps at the top and filled
     them in the callback, which doubled everybody the moment two calls
     overlapped: both cleared before either filled, then both appended.
     That is not a rare race -- refresh() calls this, and so does the
     realtime handler on the follows table, so any follow by anybody
     could trigger it.

     The counter guards the other half: a slow response that lands after
     a newer one is dropped rather than allowed to overwrite it. */
  var followSeq = 0;
  var likeSeq   = 0;
  function loadFollows(){
    var mine = ++followSeq;
    return SB.from("follows").select("follower_id,followee_id").then(function(res){
      if (res.error || mine !== followSeq) return;
      var fing = {}, fers = {}, fby = {};
      (res.data || []).forEach(function(r){
        fers[r.followee_id] = (fers[r.followee_id] || 0) + 1;
        /* The same rows, kept the other way round. "Who they follow"
           was already a filter over what is on the page; a Followers
           list is the identical table read in the other direction, so
           it costs no extra query. */
        (fby[r.followee_id] = fby[r.followee_id] || []).push(r.follower_id);
        if (uid && r.follower_id === uid) fing[r.followee_id] = true;
      });
      following = fing; followers = fers; followedBy = fby;
    }, function(){});
  }

  function setFollow(who, on){
    if (!uid || !who || who === uid) return Promise.resolve();
    /* Shown as done before the database agrees. A follow is small and
       reversible, and waiting on a round trip to redraw a button makes
       the whole page feel broken. If it fails, the reload puts it back. */
    if (on) following[who] = true; else delete following[who];
    followers[who] = Math.max(0, (followers[who] || 0) + (on ? 1 : -1));
    /* The list is kept in step with the count. They are read by
       different things -- the stats line counts followers[], the
       Followers list reads followedBy[] -- so updating one and not the
       other makes a profile disagree with itself until the next load.
       Guarded against adding yourself twice, because an optimistic
       update can run before the one it is predicting has landed. */
    var fans = followedBy[who] = (followedBy[who] || []).slice();
    var at = fans.indexOf(uid);
    if (on) { if (at < 0) fans.push(uid); }
    else if (at >= 0) fans.splice(at, 1);
    render(); paintProfile();
    if (VIEWING) paintUser();

    var q = on
      ? SB.from("follows").insert({ follower_id: uid, followee_id: who })
      : SB.from("follows").delete().eq("follower_id", uid).eq("followee_id", who);

    return q.then(function(res){
      if (res && res.error) throw res.error;
    }, function(err){
      revNote.textContent = failMsg(err);
      return loadFollows().then(function(){ render(); paintProfile(); });
    });
  }

  /* The button that goes under somebody else’s review. Never under your
     own: following yourself is refused by the database anyway, and an
     offer that cannot be taken is just clutter. */
  function followBtn(who){
    if (!uid || !who || who === uid) return null;
    var on = !!following[who];
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn ghost";
    b.style.cssText = "padding:7px 16px;font-size:.76rem";
    b.textContent = on ? "following" : "follow";
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.addEventListener("click", function(){
      b.disabled = true;
      setFollow(who, !on);
    });
    return b;
  }

  /* ================= AGREEING WITH A REVIEW =================
     A thumbs up is a follow by another name: a row that exists or does
     not, readable by everyone, writable only by the person pressing
     it. So it is built the same way, and for the same reasons.

     What is different is what it points at. A follow names a member,
     and a member is a row. A review is an object inside somebody's
     items array, so the only handle it has is the id the client gave
     it when it was written -- which is why every count here is keyed
     on a string rather than on anything the database can enforce. */

  function loadLikes(){
    var mine = ++likeSeq;
    return SB.from("review_likes").select("review_id,liker_id").then(function(res){
      if (mine !== likeSeq) return;
      /* A missing table is not an error worth showing anybody. Until
         the migration is run this select fails, and a review with no
         thumbs up looks exactly like one nobody has pressed yet. */
      if (res.error) { likesOn = false; return; }
      var n = {}, me = {};
      (res.data || []).forEach(function(r){
        n[r.review_id] = (n[r.review_id] || 0) + 1;
        if (uid && r.liker_id === uid) me[r.review_id] = true;
      });
      likes = n; iAgree = me; likesOn = true;
    }, function(){ likesOn = false; });
  }

  function setLike(id, author, on){
    if (!uid || !id || !author || author === uid) return Promise.resolve();
    /* Shown as done before the database agrees, exactly like a follow:
       it is small, it is reversible, and waiting on a round trip to
       fill in a thumb makes the dialog feel broken. If the write
       fails, the reload below puts the count back. */
    if (on) iAgree[id] = true; else delete iAgree[id];
    likes[id] = Math.max(0, (likes[id] || 0) + (on ? 1 : -1));
    render();

    var q = on
      ? SB.from("review_likes").insert({ review_id:id, author_id:author, liker_id:uid })
      : SB.from("review_likes").delete().eq("review_id", id).eq("liker_id", uid);

    return q.then(function(res){
      if (res && res.error) throw res.error;
    }, function(err){
      revNote.textContent = failMsg(err);
      return loadLikes().then(function(){ render(); });
    });
  }

  /* The thumb itself. Drawn once in index.html and referenced here, so
     a wall of twenty reviews carries one copy of the path instead of
     twenty. createElementNS, not innerHTML: an <svg> built by the HTML
     parser inside a div is not an SVG element and renders as nothing. */
  function thumbEl(){
    var NS = "http://www.w3.org/2000/svg";
    var s = document.createElementNS(NS, "svg");
    s.setAttribute("class", "tu");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("focusable", "false");
    var u = document.createElementNS(NS, "use");
    /* href rather than xlink:href: the latter is deprecated, and every
       browser this site supports has taken the plain one for years. */
    u.setAttribute("href", "#thumbup");
    s.appendChild(u);
    return s;
  }

  /* What goes on a card: the count, and nothing to press. The wall was
     deliberately stripped back to a book, an opinion and a name, and
     the whole card is already the button that opens the review. */
  function agreeCount(it){
    if (!likesOn || !it || !it.id) return null;
    var n = likes[it.id] || 0;
    if (!n) return null;                 /* nobody yet: say nothing at all */
    var w = document.createElement("span");
    w.className = "agreecount";
    w.appendChild(thumbEl());
    var t = document.createElement("span");
    t.textContent = String(n);
    w.appendChild(t);
    w.setAttribute("aria-label",
      n === 1 ? "1 person agrees with this review"
              : n + " people agree with this review");
    return w;
  }

  /* What goes in the opened review: the thumb you can actually press. */
  function agreeBtn(r){
    if (!likesOn) return null;
    var it = r && r.it;
    if (!it || !it.id) return null;      /* written before items carried ids */

    /* The two callers disagree about where the author's id lives --
       one passes it as uid, the other as id -- so both are read. */
    var author = (r.uid || r.id) || null;
    if (!author) return null;

    /* Signed out: the count still shows, and pressing it goes to the
       join form. The same offer "Sign in to follow" makes elsewhere. */
    if (!uid) {
      var a = document.createElement("a");
      a.className = "agree";
      a.href = "#join";
      a.appendChild(thumbEl());
      var an = document.createElement("span");
      an.className = "n";
      an.textContent = (likes[it.id] || 0) ? String(likes[it.id]) : "";
      a.appendChild(an);
      a.setAttribute("aria-label", "Sign in to agree with this review");
      return a;
    }

    /* Your own review. The database refuses it, and an offer that
       cannot be taken is clutter, so it reads as a count. */
    if (author === uid) return agreeCount(it);

    var b   = document.createElement("button");
    b.type  = "button";
    b.className = "agree";
    var num = document.createElement("span");
    num.className = "n";
    b.appendChild(thumbEl());
    b.appendChild(num);

    /* Repainted in place rather than rebuilt, so the button keeps
       keyboard focus when it is pressed. */
    function paint(){
      var on = !!iAgree[it.id];
      var n  = likes[it.id] || 0;
      b.setAttribute("aria-pressed", on ? "true" : "false");
      num.textContent = n ? String(n) : "";
      /* There is no word on this button, so the label has to carry
         the whole meaning for anyone not looking at it. */
      b.setAttribute("aria-label",
        (on ? "You agree with this review. " : "Agree with this review. ")
        + (n ? (n === 1 ? "1 so far." : n + " so far.") : "Nobody yet."));
    }
    paint();

    b.addEventListener("click", function(){
      setLike(it.id, author, !iAgree[it.id]).then(paint, paint);
      paint();                           /* ahead of the round trip */
    });
    return b;
  }

  /* ================= COVERS =================
     A member types a title and an author, never an ISBN, so a jacket has
     to be looked up. That happens once, HERE, while the review is being
     written, and the id is stored on the shelf item. Looking it up when
     the wall is drawn would mean a request per card on every visit, a
     flicker every time, and Open Library carrying the traffic of
     everyone READING rather than the handful of people writing.

     Free-typed titles do not always resolve to the right book, and a
     confidently wrong cover looks worse than none at all — so the
     writer is shown what was found and can cycle through the other
     matches or refuse them all. */

  var coverCache = {};

  function coverSrc(id, size){
    return "https://covers.openlibrary.org/b/id/" + encodeURIComponent(id)
         + "-" + (size || "M") + ".jpg";
  }

  /* The stand-in when there is no jacket: the title, and the author under
     it in smaller type. Not aria-hidden any more -- it is the only thing
     naming the book in that spot, so a screen reader should read it the
     way a sighted reader sees it. */
  function blankCover(it){
    var d = document.createElement("div");
    d.className = "cover";
    d.setAttribute("role", "img");
    var t = (it && it.t) ? it.t : "";
    var a = (it && it.a) ? it.a : "";
    d.setAttribute("aria-label", t ? ("No cover for " + t + (a ? " by " + a : "")) : "No cover");

    var tt = document.createElement("span");
    tt.className = "ct";
    tt.textContent = t;
    d.appendChild(tt);
    if (a) {
      var aa = document.createElement("span");
      aa.className = "ca";
      aa.textContent = a;
      d.appendChild(aa);
    }
    return d;
  }

  function coverEl(it){
    if(!it || !it.c) return blankCover(it);
    var img = document.createElement("img");
    img.className = "cover";
    img.loading = "lazy";
    img.decoding = "async";
    img.width = 62; img.height = 93;
    img.alt = it.t ? ("Cover of " + it.t + (it.a ? " by " + it.a : "")) : "Book cover";
    img.src = coverSrc(it.c, "M");
    /* A missing jacket, a blocked request or no network must not leave a
       broken-image icon sitting in the middle of somebody's shelf. */
    img.addEventListener("error", function(){
      if(img.parentNode) img.parentNode.replaceChild(blankCover(it), img);
    });
    return img;
  }

  /* Wraps a cover and the words about it into one row. */
  function bookRow(it, said){
    var row = document.createElement("div");
    row.className = "bookrow";
    row.appendChild(coverEl(it));
    var col = document.createElement("div");
    col.className = "said";
    said.forEach(function(n){ if(n) col.appendChild(n); });
    row.appendChild(col);
    return row;
  }

  /* How many are shown. Twenty are asked for so that five can be
     chosen: Open Library answers in its own relevance order, and
     relevance alone used to put "El gran Gatsby" on the third tile for
     anybody who typed "gatsby". */
  var PICK_SHOW = 5, PICK_POOL = 20;

  function findBooks(title, author){
    var q = "https://openlibrary.org/search.json?limit=" + PICK_POOL
          /* language is every language this WORK has been published in,
             not the language of one edition, so "eng" in it means an
             English edition exists. readinglog_count is how many people
             have the book on a shelf -- the nearest thing this API has
             to "popular", and far better spread than ratings_count,
             which is empty for most of what gets recommended here. */
          + "&fields=title,author_name,cover_i,language,readinglog_count"
          + "&title=" + encodeURIComponent(title)
          + (author ? "&author=" + encodeURIComponent(author) : "");
    if(coverCache[q]) return Promise.resolve(coverCache[q]);
    return fetch(q).then(function(r){ return r.ok ? r.json() : {docs:[]}; })
      .then(function(d){
        var all = (d.docs || []).filter(function(x){ return x && x.cover_i; });

        /* English editions first, then the most-read first within them.

           DEMOTED, NOT DROPPED. Blurb has a Maltese shelf, and Sajf has
           exactly one edition in one language. Filtering non-English out
           would make a book like that unreachable from the picker -- it
           could only ever be typed and kept with "use what I typed".
           Pushed down, it is still there for the reader who wants it.

           Array.prototype.sort is stable, which is what protects the
           obscure: two books nobody has shelved both score zero and so
           keep the order Open Library gave them, which is relevance.
           Only books people have actually read can climb. */
        var eng = [], rest = [];
        all.forEach(function(x){
          ((x.language || []).indexOf("eng") >= 0 ? eng : rest).push(x);
        });
        eng.sort(function(a, b){
          return (b.readinglog_count || 0) - (a.readinglog_count || 0);
        });

        var out = eng.concat(rest)
          .slice(0, PICK_SHOW)
          .map(function(x){
            return { c:x.cover_i, t:x.title || "", a:(x.author_name || [])[0] || "" };
          });
        coverCache[q] = out;
        return out;
      /* Open Library being slow or unreachable is not an error worth
         showing anybody: the review simply goes up without a jacket. */
      }, function(){ return []; });
  }

  /* The same search, one step more forgiving: when an author-qualified
     search finds nothing, ask again on the title alone. A reader who
     typed the author's name slightly wrong still gets their book.

     It used to live beside the recommend form, which was the only thing
     that used it. It belongs here now that four of the five pickers do. */
  function findBooksLoose(title, author){
    return findBooks(title, author).then(function(list){
      if ((list && list.length) || !author) return list;
      return findBooks(title, "");
    });
  }

  /* ONE BOOK PICKER, FIVE PLACES.

     A book gets typed in five pairs of fields: the review composer, the
     recommend composer, the join form's "reading now", and both reader
     card fields. They had three different behaviours between them --
     the review form kept whatever was typed, the recommend form quietly
     swapped in the match at submit, and the card fields looked a cover
     up without ever saying so. Three answers to one question, and two
     of them invisible.

     This is the one answer. Every pair gets the same box: the matches
     Open Library returned, the first one taken, the rest a press away,
     and a way back to exactly what was typed.

     WHAT IT GUARANTEES: the fields and what gets stored are the same
     words. Nothing is substituted behind the form.

     o.title / o.author  the two inputs
     o.box               the container, hidden until there is something
     o.label / o.list    the line of words, and where the tiles go
     o.mine              "use what I typed"
     o.more              "show the others", for reopening a collapsed list
     o.loose             retry without the author when nothing is found
                         (findBooksLoose; what the recommend form and
                         the card fields have always done) */
  function bookPicker(o){
    /* A stub rather than null, so every caller can say picker.settle()
       without first asking whether the markup for that one exists. */
    if(!o.title || !o.box) return {
      settle: function(){}, cover: function(){ return null; },
      refused: function(){ return false; }, found: function(){ return false; },
      hold: function(){}, clear: function(){},
    };
    var S = { list:[], ix:0, cover:null, key:"", refused:false,
              typed:null, explicit:false, applied:false, timer:null,
              /* Collapsed to the one that was pressed. Only a deliberate
                 press sets it -- see take(). */
              only:false };

    function au(){ return o.author ? (o.author.value || "").trim() : ""; }
    function ti(){ return (o.title.value || "").trim(); }
    function keyNow(){ return ti() + "\u0000" + au(); }

    /* Somebody is still working in here, so the fields are theirs. */
    function busy(){
      var el = document.activeElement;
      return el === o.title || el === o.author ||
             (o.box.contains && o.box.contains(el));
    }

    /* Only the outline moves. Rebuilding the tiles here would destroy
       the one being clicked before the click landed on it -- a blur
       fires first, and a blur is one of the things that calls this. */
    function mark(){
      var on = S.list.length ? S.ix % S.list.length : -1;
      var tiles = o.list.querySelectorAll(".match");
      Array.prototype.forEach.call(tiles, function(t){
        /* By data-ix, never by position. Once the list has collapsed
           there is one tile sitting at position 0 while S.ix still says
           2, and a positional test leaves the chosen book unmarked --
           on exactly the slides where it matters most. */
        var is = Number(t.getAttribute("data-ix")) === on;
        t.classList.toggle("is-on", is);
        t.setAttribute("aria-pressed", is ? "true" : "false");
      });
      S.cover = on < 0 ? null : S.list[on].c;
    }

    function draw(){
      o.list.textContent = "";
      if(!S.list.length){
        S.cover = null;
        o.label.textContent = S.refused
          ? "Going up with the words you typed, and no jacket."
          : "No match found \u2014 it goes up with the words you typed.";
        if(o.mine) o.mine.hidden = true;
        if(o.more) o.more.hidden = true;
        return;
      }
      /* Collapsed: the one that was chosen, named back to the reader.
         A tick would say something happened; the title says what. */
      var only = S.only ? S.ix % S.list.length : -1;
      o.label.textContent = only >= 0
        ? (S.list[only].t || "That one") + " it is. This is what goes up."
        : "Is it one of these? Keep typing to narrow it down.";

      S.list.forEach(function(m, i){
        /* Everything but the chosen one leaves, and the index it keeps
           is its real one, so pressing it again still means itself. */
        if(only >= 0 && i !== only) return;
        var tile = document.createElement("button");
        /* Every one of these sits inside a form. */
        tile.type = "button";
        tile.className = "match";
        tile.setAttribute("data-ix", i);
        tile.appendChild(coverEl({ c:m.c, t:m.t, a:m.a }));
        var t = document.createElement("span");
        t.className = "mt"; t.textContent = m.t || "Untitled";
        tile.appendChild(t);
        if(m.a){
          var a = document.createElement("span");
          a.className = "ma"; a.textContent = m.a;
          tile.appendChild(a);
        }
        o.list.appendChild(tile);
      });
      if(o.mine) o.mine.hidden = false;
      /* The way back. Without it, changing your mind means retyping. */
      if(o.more) o.more.hidden = !S.only || S.list.length < 2;
      mark();
    }

    /* Taking one. The author is only written when there is one to
       write: a search can return a title with no author_name, and
       blanking a name somebody typed is worse than leaving it. */
    function take(i, byHand){
      var m = S.list[i];
      if(!m) return;
      S.ix = i;
      if(m.t) o.title.value = m.t;
      if(m.a && o.author) o.author.value = m.a;
      /* The fields just changed without anybody typing, which to the
         blur handler is indistinguishable from typing. Recording them
         as already looked up is what stops the search running again
         and throwing the choice away. */
      S.key = keyNow();
      S.applied = true;

      /* A press collapses the list to the one pressed; the automatic
         take that happens when results land does NOT. If it did, the
         other four would be gone before anybody saw them and this would
         hide the choice rather than confirm it.

         draw() is safe here and not in the automatic case: the click has
         already landed on the tile, so rebuilding cannot steal it. The
         automatic path runs off a blur, which fires BEFORE the click,
         and rebuilding there would destroy the tile mid-press. */
      if(byHand){
        S.explicit = true;
        S.only = true;
        draw();
      } else {
        mark();
      }
    }

    function look(){
      var t = ti(), a = au(), key = t + "\u0000" + a;
      if(!t){
        o.box.hidden = true;
        S.list = []; S.cover = null; S.key = ""; S.refused = false;
        S.explicit = false; S.applied = false; S.only = false;
        return;
      }
      if(key === S.key) return;            /* nothing has changed */
      S.key = key;
      S.refused = false; S.explicit = false; S.applied = false; S.only = false;
      /* Kept so "use what I typed" has something to put back. */
      S.typed = { t:t, a:a };
      o.box.hidden = false;
      o.list.textContent = "";
      o.label.textContent = "Looking this one up\u2026";
      if(o.mine) o.mine.hidden = true;

      (o.loose ? findBooksLoose : findBooks)(t, a).then(function(res){
        if(S.key !== key) return;          /* they kept typing */
        S.list = res || []; S.ix = 0;
        draw();
        /* Fill the fields in, but not out from under somebody mid-word:
           if they are still in there, it waits for them to leave. */
        if(S.list.length && !busy()) take(0, false);
      });
    }

    o.title.addEventListener("input", function(){
      clearTimeout(S.timer); S.timer = setTimeout(look, 600);
    });
    if(o.author) o.author.addEventListener("input", function(){
      clearTimeout(S.timer); S.timer = setTimeout(look, 600);
    });

    /* Leaving the fields settles whatever is outstanding. Synchronous
       on purpose: pressing the form's own button blurs the field first,
       so a deferred fill would land after the submit had read them. */
    function leave(){ look(); settle(); }
    o.title.addEventListener("blur", leave);
    if(o.author) o.author.addEventListener("blur", leave);

    o.list.addEventListener("click", function(e){
      var tile = e.target.closest && e.target.closest("[data-ix]");
      if(tile) take(Number(tile.getAttribute("data-ix")), true);
    });

    /* Reopening the list. The choice already made stays outlined, so
       this shows what else there was rather than undoing anything --
       undoing is what "use what I typed" is for. */
    if(o.more) o.more.addEventListener("click", function(){
      S.only = false;
      draw();
    });

    if(o.mine) o.mine.addEventListener("click", function(){
      /* A decision, not a failed search, and the line underneath has to
         say which happened. It puts back the exact words that were
         typed -- which is the whole of the promise that nothing is
         rewritten without a way out. */
      S.refused = true;
      if(S.typed){
        o.title.value = S.typed.t;
        if(o.author) o.author.value = S.typed.a;
      }
      S.list = []; S.cover = null; S.explicit = false; S.applied = false;
      S.only = false;
      S.key = keyNow();
      draw();
    });

    /* Called by every submit handler before it reads the fields. A form
       sent with Enter never blurs anything, so without this the words
       on screen and the words saved could still differ. */
    function settle(){
      if(S.refused || S.explicit || S.applied) return;
      if(!S.list.length || busy()) return;
      take(S.ix % S.list.length, false);
    }

    return {
      settle: settle,
      cover: function(){ return S.cover; },
      refused: function(){ return S.refused; },
      found: function(){ return S.list.length > 0; },
      /* Editing an existing entry: keep the jacket it already had
         rather than looking the same question up again. */
      hold: function(cover){
        clearTimeout(S.timer);
        S.list = []; S.ix = 0; S.cover = cover || null;
        S.key = ""; S.refused = false; S.explicit = false; S.applied = false;
        S.only = false;
        o.box.hidden = true;
      },
      clear: function(){
        clearTimeout(S.timer);
        S.list = []; S.ix = 0; S.cover = null; S.key = "";
        S.refused = false; S.explicit = false; S.applied = false; S.typed = null;
        S.only = false;
        o.box.hidden = true;
      },
    };
  }

  /* Who you follow, and what they have been reading. Both are drawn
     from `rows`, which the wall already loaded, so neither costs a
     query. */
  /* The lists of people moved into a dialog, opened from the counts on
     the stat line. See openPeople(). Printing both lists down the page
     was most of what made the profile long. */
  /* From people you follow: the three newest, compact, and clamped like
     every other review on the site. A feed is a nudge, not a reading
     list -- "See all" goes to the wall, which is the place built for
     reading them. */
  var FEED_SHOWN = 3;

  /* Two on Beyond the Blurb, not one. A single review reads as an
     example of what a review is; two read as the start of a wall,
     which is what the button underneath then offers to show you. */
  var TEASE_SHOWN = 2;

  function paintFeed(who){
    var wrap = $("pfeedwrap"), box = $("pfeed");
    if (!box || !wrap) return;
    box.textContent = "";

    var mix = [];
    rows.forEach(function(r){
      if (!following[r.id]) return;
      (r.b.items || []).forEach(function(it){
        if (it && typeof it === "object") mix.push({ it: it, b: r.b, uid: r.id });
      });
    });
    mix.sort(function(x, y){ return (y.it.at || 0) - (x.it.at || 0); });

    wrap.hidden = mix.length === 0;
    if (!mix.length) return;

    mix.slice(0, FEED_SHOWN).forEach(function(r){
      var card = document.createElement("article");
      card.className = "card minw stack feedcard";
      card.style.gap = "9px";

      var rt = null;
      if (r.it.s) {
        rt = document.createElement("span");
        rt.className = "rating";
        fillRating(rt, r.it.s);
      }
      var h = document.createElement("h3");
      h.className = "h3";
      h.textContent = (r.it.t || "Untitled") + (r.it.a ? " \u2014 " + r.it.a : "");
      card.appendChild(bookRow(r.it, [rt, h]));

      if (r.it.b) {
        var para = document.createElement("p");
        para.textContent = r.it.b;
        card.appendChild(para);
      }

      var by = document.createElement("div");
      by.className = "byline";
      var nm = document.createElement("span");
      nm.style.fontWeight = "800";
      nm.style.color = "var(--ink-deep)";
      nm.appendChild(document.createTextNode("\u2014 "));
      nm.appendChild(memberLink(r.b));
      by.appendChild(nm);
      var fc = agreeCount(r.it);
      if (fc) by.appendChild(fc);
      card.appendChild(by);

      /* The same way in as the wall: the whole review in the dialog,
         never printed down the page. markCut() adds the button once the
         page is on screen and it can tell whether the text is cut. */
      card.addEventListener("click", function(e){
        if (e.target.closest("a,button")) return;
        openReview(r, null);
      });
      box.appendChild(card);
    });
    setTimeout(markCut, 0);
  }


  /* ================= SOMEBODY ELSE'S SHELF =================
     Everything here is already public: the shelves table is readable by
     everyone, and so is the follows table. This page does not reveal
     anything new, it just puts what is already readable at an address.

     What it deliberately does not carry is the email address. That sits
     in auth.users, which nothing on this page can read, and in #me,
     which is a different page. There is no branch here that could show
     it by mistake, because it is not here to show.
     ========================================================= */
  var VIEWING = null;


  /* ==================================================================
     The reader card  (Phase 2)

     Five optional things a member may say about themselves. Optional is
     the whole design: every field starts empty, an empty field simply
     does not appear on a public profile, and nobody is ever asked to
     fill one in before they can use the site.

     The fields live on public.shelves, added by
     supabase/migrations/001_reader_card.sql.
     ================================================================== */

  /* The thirteen, spelled once. The same list is in the database as a
     check constraint, and these two must agree: a genre typed here that
     the constraint does not know is a save that fails at the last
     moment, which is the worst place to find out. */
  var GENRES = [
    "Literary fiction", "Crime & thriller", "Fantasy & sci-fi", "Romance",
    "Comics & graphic novels", "Classics", "Biography & memoir",
    "Science & ideas", "Self-help & psychology", "Horror", "Young adult",
    "History & politics", "Poetry"
  ];

  var BIO_MAX = 140, AUTHORS_MAX = 5;

  /* A partial write, on purpose. update() sets the columns it is given
     and leaves every other one alone, which is what a page editing five
     fields should do. The review save upserts the whole row and has to
     carry the card through by hand; this one does not. */
  function saveCard(patch){
    if (!SB || !uid) return Promise.reject({ code: "signed_out" });
    return SB.from("shelves").update(patch).eq("user_id", uid).then(function(res){
      if (res.error) return Promise.reject(res.error);
      return refresh();
    });
  }

  /* A chip. Used for genres and for authors, read-only on a profile and
     pressable in the editor. */
  function chip(text, onRemove){
    var el = document.createElement(onRemove ? "button" : "span");
    el.className = "chip";
    if (onRemove) {
      el.type = "button";
      el.setAttribute("aria-label", "Remove " + text);
      el.appendChild(document.createTextNode(text));
      var x = document.createElement("span");
      x.className = "x";
      x.setAttribute("aria-hidden", "true");
      x.textContent = "×";
      el.appendChild(x);
      el.addEventListener("click", onRemove);
    } else {
      el.textContent = text;
    }
    return el;
  }

  /* reviews written, recs made, average rating given, top genre.
     "Keep it light" was the instruction, so nothing here is a query:
     every number is counted from what the page already holds. */
  function statsFor(b, id){
    var items = (b && b.items) || [];
    var rated = items.filter(function(i){ return i && i.stars > 0; });
    var sum = 0;
    rated.forEach(function(i){ sum += i.stars; });

    var recs = 0;
    recRows.forEach(function(r){ if (r.user_id === id) recs++; });

    var out = [];
    out.push(items.length + (items.length === 1 ? " review" : " reviews"));
    out.push(recs + (recs === 1 ? " rec" : " recs"));
    if (rated.length) {
      /* One decimal place, and only when it says something: "4 stars"
         reads better than "4.0 stars". */
      var avg = sum / rated.length;
      var shown = (Math.round(avg * 10) / 10);
      out.push(shown + (shown === 1 ? " star average" : " stars average"));
    }
    if (b && b.genres && b.genres.length) out.push(b.genres[0]);
    return out;
  }

  /* One of the two single books, drawn the way books are drawn
     everywhere else on the site. */
  function cardBook(label, bk){
    var wrap = document.createElement("div");
    wrap.className = "cardbook";

    var h = document.createElement("span");
    h.className = "cardbooklabel";
    h.textContent = label;
    wrap.appendChild(h);

    var row = document.createElement("div");
    row.className = "bookrow";
    row.appendChild(coverEl(bk));

    var txt = document.createElement("div");
    txt.className = "stack";
    txt.style.gap = "2px";
    var t = document.createElement("strong");
    t.textContent = bk.t;
    txt.appendChild(t);
    if (bk.a) {
      var a = document.createElement("span");
      a.className = "muted";
      a.textContent = bk.a;
      txt.appendChild(a);
    }
    row.appendChild(txt);
    wrap.appendChild(row);
    return wrap;
  }

  /* The card as everybody else sees it. Empty fields are not rendered
     at all -- an empty profile should look like a quiet one, not like a
     form somebody abandoned. */
  function paintCard(into, b, id, skipBooks){
    if (!into) return;
    into.textContent = "";
    if (!b) { into.hidden = true; return; }

    var any = false;

    if (b.bio) {
      var p = document.createElement("p");
      p.className = "cardbio";
      p.textContent = b.bio;
      into.appendChild(p);
      any = true;
    }

    if (b.genres && b.genres.length) {
      var g = document.createElement("div");
      g.className = "chips";
      g.setAttribute("aria-label", "Genres they read");
      b.genres.forEach(function(x){ g.appendChild(chip(x)); });
      into.appendChild(g);
      any = true;
    }

    if (b.authors && b.authors.length) {
      var a2 = document.createElement("div");
      a2.className = "chips quiet";
      a2.setAttribute("aria-label", "Favourite authors");
      b.authors.forEach(function(x){ a2.appendChild(chip(x)); });
      into.appendChild(a2);
      any = true;
    }

    /* On your own shelf the two books get a section of their own, so
       the card does not print them twice. */
    if (!skipBooks && (b.reading || b.starter)) {
      var books = document.createElement("div");
      books.className = "cardbooks";
      if (b.reading) books.appendChild(cardBook("Reading now", b.reading));
      if (b.starter) books.appendChild(cardBook("The book that made me a reader", b.starter));
      into.appendChild(books);
      any = true;
    }

    into.hidden = !any;
  }

  /* The people who follow somebody, as a list rather than a number. */



  /* ---------- the reader card, as a form ---------- */

  var cardGenres = [], cardAuthors = [], cardWired = false, cardDirty = false;

  function cardBioCount(){
    var ta = $("cardbio"), out = $("cardbiocount");
    if (!ta || !out) return;
    var left = BIO_MAX - ta.value.length;
    out.textContent = left + (left === 1 ? " character left" : " characters left");
    out.style.color = left <= 10 ? "var(--ink)" : "";
  }

  function paintCardAuthors(){
    var box = $("cardauthorlist"), note = $("cardauthornote");
    if (!box) return;
    box.textContent = "";
    cardAuthors.forEach(function(name, i){
      box.appendChild(chip(name, function(){
        cardAuthors.splice(i, 1);
        cardDirty = true;
        paintCardAuthors();
      }));
    });
    if (note) note.textContent = cardAuthors.length >= AUTHORS_MAX
      ? "Five is the limit. Remove one to add another."
      : "";
    var add = $("cardauthoradd"), inp = $("cardauthorin");
    if (add) add.disabled = cardAuthors.length >= AUTHORS_MAX;
    if (inp) inp.disabled = cardAuthors.length >= AUTHORS_MAX;
  }

  function paintCardGenres(){
    var box = $("cardgenres");
    if (!box) return;
    [].forEach.call(box.querySelectorAll("button"), function(b){
      var on = cardGenres.indexOf(b.getAttribute("data-genre")) >= 0;
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function addCardAuthor(){
    var inp = $("cardauthorin");
    if (!inp) return;
    var v = inp.value.replace(/\s+/g, " ").trim();
    var msg = $("cardmsg");
    if (!v) return;
    if (cardAuthors.length >= AUTHORS_MAX) return;
    /* Case-insensitively the same author twice is a typo, not a
       stronger opinion. */
    var dup = cardAuthors.some(function(x){ return x.toLowerCase() === v.toLowerCase(); });
    if (dup) { if (msg) msg.textContent = v + " is already there."; inp.value = ""; return; }
    cardAuthors.push(v);
    cardDirty = true;
    inp.value = "";
    if (msg) msg.textContent = "";
    paintCardAuthors();
    inp.focus();
  }

  function wireCard(){
    if (cardWired) return;
    var box = $("cardgenres");
    if (!box) return;
    cardWired = true;

    GENRES.forEach(function(g){
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip pickable";
      b.setAttribute("data-genre", g);
      b.setAttribute("aria-pressed", "false");
      b.textContent = g;
      b.addEventListener("click", function(){
        var i = cardGenres.indexOf(g);
        if (i >= 0) cardGenres.splice(i, 1); else cardGenres.push(g);
        cardDirty = true;
        paintCardGenres();
      });
      box.appendChild(b);
    });

    var ta = $("cardbio");
    if (ta) ta.addEventListener("input", function(){ cardDirty = true; cardBioCount(); });

    var add = $("cardauthoradd");
    if (add) add.addEventListener("click", addCardAuthor);

    var inp = $("cardauthorin");
    if (inp) inp.addEventListener("keydown", function(e){
      /* Enter adds the author rather than submitting anything. Without
         this, Enter in a one-line field does nothing and feels broken. */
      if (e.key === "Enter") { e.preventDefault(); addCardAuthor(); }
    });

    ["cardreadt","cardreada","cardstartt","cardstarta"].forEach(function(id){
      var el = $(id);
      if (el) el.addEventListener("input", function(){ cardDirty = true; });
    });

    var save = $("cardsave");
    if (save) save.addEventListener("click", submitCard);
  }

  /* The editor is filled from the saved row, but never while somebody is
     part way through typing into it -- a realtime update landing mid
     sentence must not take the sentence away. */
  function fillCard(){
    wireCard();
    if (cardDirty || !mine) return;
    var b = mine.b;

    var ta = $("cardbio");
    if (ta) ta.value = b.bio || "";
    cardBioCount();

    cardGenres  = (b.genres  || []).slice();
    cardAuthors = (b.authors || []).slice();
    paintCardGenres();
    paintCardAuthors();

    if ($("cardreadt"))  $("cardreadt").value  = b.reading ? b.reading.t : "";
    if ($("cardreada"))  $("cardreada").value  = b.reading ? b.reading.a : "";
    if ($("cardstartt")) $("cardstartt").value = b.starter ? b.starter.t : "";
    if ($("cardstarta")) $("cardstarta").value = b.starter ? b.starter.a : "";
  }

  /* A title with no cover is fine; a cover is a bonus. So the lookup
     never blocks the save and never fails it -- if Open Library is slow
     or has never heard of the book, it is stored without a jacket and
     the Phase 1 fallback cover draws the title and author instead. */
  /* The jacket a picker is already showing, or the old silent lookup
     when there is no picker answer to use.

     coverFor has always quietly searched and taken the first result, so
     these fields have had a cover chosen for them from the beginning --
     nobody was ever shown which one, or given a way to say no. Now that
     there is a box above the button, what it shows is what gets saved,
     and a refusal means no jacket rather than a silent one. */
  function coverFrom(picker, title, author, had){
    var c = picker && picker.cover();
    if (c) return Promise.resolve(String(c));
    if (picker && picker.refused()) return Promise.resolve(null);
    return coverFor(title, author, had);
  }

  function coverFor(title, author, had){
    if (!title) return Promise.resolve(null);
    /* Unchanged book: keep the jacket it already had rather than
       asking Open Library the same question twice. */
    if (had && had.t === title && had.a === (author || "")) return Promise.resolve(had.c);
    return findBooksLoose(title, author).then(function(list){
      return (list && list.length) ? String(list[0].c) : null;
    }, function(){ return null; });
  }

  function submitCard(){
    var msg = $("cardmsg"), save = $("cardsave");
    if (!uid) { if (msg) msg.textContent = "You are signed out."; return; }

    var bio = ($("cardbio") ? $("cardbio").value : "").replace(/\s+/g, " ").trim();
    if (bio.length > BIO_MAX) bio = bio.slice(0, BIO_MAX);

    /* Settle first: these are read by a button, and a button press
       blurs nothing when the field was never focused. */
    pickCardRead.settle(); pickCardStart.settle();
    var rt = ($("cardreadt")  ? $("cardreadt").value  : "").trim();
    var ra = ($("cardreada")  ? $("cardreada").value  : "").trim();
    var st = ($("cardstartt") ? $("cardstartt").value : "").trim();
    var sa = ($("cardstarta") ? $("cardstarta").value : "").trim();

    /* An author with no title is a record of nothing, and the database
       check constraint refuses it. Saying so here is kinder than
       letting Postgres say it. */
    if (!rt && ra) { if (msg) msg.textContent = "Reading now needs a title, not just an author."; return; }
    if (!st && sa) { if (msg) msg.textContent = "That book needs a title, not just an author."; return; }

    if (save) save.disabled = true;
    if (msg) msg.textContent = "Saving…";

    /* Name and username ride along, because this dialog is now the only
       place either can be changed from the shelf. They go through the
       shelves update separately, after the card is saved. */
    var newName = ($("cardname") ? $("cardname").value : "").replace(/\s+/g," ").trim().slice(0,40);
    var newUser = ($("cardusername") ? $("cardusername").value : "").trim().toLowerCase();
    var had = mine ? mine.b : null;
    Promise.all([
      coverFrom(pickCardRead,  rt, ra, had && had.reading),
      coverFrom(pickCardStart, st, sa, had && had.starter)
    ]).then(function(covers){
      return saveCard({
        bio:              bio || null,
        genres:           cardGenres.length  ? cardGenres.slice()  : null,
        fav_authors:      cardAuthors.length ? cardAuthors.slice() : null,
        reading_title:    rt || null,
        reading_author:   rt ? (ra || null) : null,
        reading_cover_id: rt ? covers[0] : null,
        starter_title:    st || null,
        starter_author:   st ? (sa || null) : null,
        starter_cover_id: st ? covers[1] : null
      });
    }).then(function(){
      /* Only written when actually changed, so an unchanged username
         cannot trip the uniqueness check against itself. */
      var patch = {};
      if (newName && newName !== (had && had.name)) patch.name = newName;
      if (newUser && newUser !== (had && had.user)) patch.username = newUser;
      if (!Object.keys(patch).length) return null;
      return SB.from("shelves").update(patch).eq("user_id", uid).then(function(res){
        if (res.error) return Promise.reject(res.error);
        return refresh();
      });
    }).then(function(){
      cardDirty = false;
      if (save) save.disabled = false;
      if (msg) msg.textContent = "Saved.";
      fillCard();
      var box = $("editbox");
      if (box && box.open) setTimeout(function(){ box.close(); }, 450);
    }, function(err){
      if (save) save.disabled = false;
      if (msg) msg.textContent = failMsg(err);
    });
  }

  /* ==================================================================
     Shelves as covers  (Phase 3)

     The same three shelves on your own page and on anybody else's:
     what they reviewed, what they recommended, what they mean to read.
     A grid of jackets rather than a list of lines, because a shelf is
     a thing you recognise before you read it.
     ================================================================== */

  var shelfTab = { p: "reviewed", u: "reviewed" };

  function shelfBooks(which, id){
    if (which === "reviewed") {
      var row = null;
      rows.forEach(function(r){ if (r.id === id) row = r; });
      return ((row && row.b.items) || []).map(function(it){
        return { t: it.t, a: it.a, c: it.c, review: it, stars: it.s };
      });
    }
    if (which === "recommended") {
      return recRows.filter(function(r){ return r.user_id === id; })
        .map(function(r){ return { t:r.title, a:r.author, c:r.cover_id,
                                   why:r.why, at:r.created_at, recId:r.id }; });
    }
    return wantOf(id).map(function(r){
      return { t:r.title, a:r.author, c:r.cover_id, wantId:r.id };
    });
  }

  function emptyWords(which, mine){
    if (which === "reviewed")    return mine
      ? "No reviews yet. Beyond the Blurb is where the first one goes."
      : "No reviews yet.";
    if (which === "recommended") return mine
      ? "Nothing pushed yet. Our Recs is where you push one."
      : "Nothing recommended yet.";
    return mine
      ? "Nothing on the list yet. There is a + want to read button under every book on the site."
      : "Nothing on their list yet.";
  }

  /* One jacket, its title underneath, and whatever can be done with it.
     The cover is a button only when pressing it would do something --
     a review to open. Otherwise it is an image, because a control that
     does nothing is worse than no control. */
  function shelfCard(bk, which, mine, id){
    var li = document.createElement("li");
    li.className = "shelfcard";

    /* Two kinds of jacket open something: a review to read, and a
       recommendation to look at properly. The third shelf, want to
       read, is a list of intentions and has nothing behind it. */
    var opens = which === "reviewed" && bk.review ? "review"
              : which === "recommended" ? "rec" : "";
    var top;
    if (opens) {
      top = document.createElement("button");
      top.type = "button";
      top.className = "shelfopen";
      top.setAttribute("aria-label", opens === "review"
        ? "Read the review of " + (bk.t || "this book")
        : "Look at " + (bk.t || "this book"));
      top.addEventListener("click", function(){
        if (opens === "rec") { openRec(bk, mine, id); return; }
        var row = null;
        rows.forEach(function(r){ if (r.id === id) row = r; });
        openReview({ it: bk.review, b: row && row.b, id: id }, null);
      });
    } else {
      top = document.createElement("div");
      top.className = "shelfopen plain";
    }
    top.appendChild(coverEl(bk));
    li.appendChild(top);

    var t = document.createElement("span");
    t.className = "shelft";
    t.textContent = bk.t || "Untitled";
    li.appendChild(t);

    if (bk.a) {
      var a = document.createElement("span");
      a.className = "shelfa";
      a.textContent = bk.a;
      li.appendChild(a);
    }

    if (which === "reviewed" && bk.stars) {
      var st = document.createElement("span");
      st.className = "shelfstars";
      st.textContent = bk.stars + (bk.stars === 1 ? " star" : " stars");
      li.appendChild(st);
    }

    /* Your own review: the two things the old list let you do with it.
       Losing these to a prettier grid would have been a regression --
       posting a review you cannot afterwards fix is worse than no
       grid. */
    if (which === "reviewed" && mine && bk.review && bk.review.id) {
      var tools = document.createElement("span");
      tools.className = "shelftools";

      var edit = document.createElement("button");
      edit.type = "button";
      edit.className = "shelfoff";
      edit.textContent = "edit";
      edit.setAttribute("aria-label", "Edit your review of " + (bk.t || "this book"));
      edit.addEventListener("click", function(){ editReview(bk.review.id); });
      tools.appendChild(edit);

      var del = document.createElement("button");
      del.type = "button";
      del.className = "shelfoff";
      del.textContent = "remove";
      del.setAttribute("aria-label", "Remove your review of " + (bk.t || "this book"));
      del.addEventListener("click", function(){ removeItem(uid, bk.review.id); });
      tools.appendChild(del);

      li.appendChild(tools);
    }

    /* On your own want-to-read shelf, the way back off it. */
    if (which === "want" && mine) {
      var off = document.createElement("button");
      off.type = "button";
      off.className = "shelfoff";
      off.textContent = "remove";
      off.setAttribute("aria-label", "Take " + (bk.t || "this book") + " off your want-to-read shelf");
      off.addEventListener("click", function(){ toggleWant(bk.t, bk.a, bk.c, off); });
      li.appendChild(off);
    }

    /* On somebody else's shelf, the way to put it on your own. */
    if (!mine && which !== "want") {
      var add = wantBtn(bk.t, bk.a, bk.c, true);
      if (add) { add.classList.add("shelfadd"); li.appendChild(add); }
    }

    return li;
  }

  function paintShelfOne(prefix, id, mine){
    var grid = $(prefix + "grid");
    if (!grid) return;

    var which = shelfTab[prefix] || "reviewed";
    var books = shelfBooks(which, id);

    /* The selected tab, and the panel's label with it, so a screen
       reader reading the grid is told which shelf it is looking at. */
    ["reviewed", "recommended", "want"].forEach(function(nm){
      var b = $(prefix + "tab-" + nm);
      if (!b) return;
      var on = nm === which;
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
      if (on) grid.setAttribute("aria-labelledby", b.id);
      /* The count rides on the tab, where it answers "is there anything
         under here" before it is pressed. */
      var n = shelfBooks(nm, id).length;
      var label = { reviewed:"Reviewed", recommended:"Recommended", want:"Want to read" }[nm];
      b.textContent = n ? label + " (" + n + ")" : label;
    });

    /* The add button belongs to your own shelf only -- there is no
       adding to somebody else's -- and it says what it will do, which
       depends on which shelf you are looking at. */
    var add = $(prefix + "tab-add");
    if (add) {
      add.hidden = !mine;
      add.dataset.tab = which;
      add.title = which === "want" ? "Find a book to add"
                : which === "recommended" ? "Recommend a book"
                : "Write a review";
      add.setAttribute("aria-label", add.title);
    }

    grid.textContent = "";
    if (!books.length) {
      var p = document.createElement("p");
      p.className = "muted shelfempty";
      p.textContent = emptyWords(which, mine);
      grid.appendChild(p);
      return;
    }
    var ul = document.createElement("ul");
    ul.className = "covergridlist";
    books.forEach(function(bk){ ul.appendChild(shelfCard(bk, which, mine, id)); });
    grid.appendChild(ul);
  }

  /* The club book gets the same button as everything else. It lives in
     markup rather than being built from the heading, so the title it
     stores survives the copy being edited. Repainted whenever the shelf
     changes, so it flips to "on your list" without a reload. */
  function paintClubWant(){
    var row = $("sularow");
    if (!row) return;
    var old = row.querySelector(".wantclub");
    if (old) old.remove();
    var b = wantBtn(row.getAttribute("data-title"), row.getAttribute("data-author"), null);
    if (b) { b.classList.add("wantclub"); row.appendChild(b); }
  }

  function paintShelfTabs(){
    paintClubWant();
    paintClubRead();
    if (uid && mine) paintShelfOne("p", uid, true);
    if (VIEWING) {
      var r = rowForUsername(VIEWING);
      if (r) paintShelfOne("u", r.id, r.id === uid);
    }
  }

  /* Wired once. Arrow keys move between tabs the way a tablist is
     expected to, because role="tablist" is a promise about the
     keyboard as much as a label. */
  var tabsWired = false;
  function wireShelfTabs(){
    if (tabsWired) return;
    tabsWired = true;
    ["p", "u"].forEach(function(prefix){
      var names = ["reviewed", "recommended", "want"];
      names.forEach(function(nm, i){
        var b = $(prefix + "tab-" + nm);
        if (!b) return;
        b.addEventListener("click", function(){
          shelfTab[prefix] = nm;
          paintShelfTabs();
        });
        b.addEventListener("keydown", function(e){
          var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          var next = names[(i + step + names.length) % names.length];
          shelfTab[prefix] = next;
          paintShelfTabs();
          var el = $(prefix + "tab-" + next);
          if (el) el.focus();
        });
      });
    });
  }

  /* ==================================================================
     The welcome step  (Phase 4)

     One screen, shown once, after an account is made. Everything on it
     is optional and it writes to the same five Phase 2 columns the
     shelf editor writes to -- there is no onboarding-only data, so
     there is nothing here that has to be reconciled later.

     NOTE ON ONE FIELD. The brief asked for "a book you loved recently".
     Phase 2 has no such column: it has "reading now" and "the book that
     made me a reader", and neither is the same question. Rather than
     add a third column for one screen, this asks what you are reading
     now, which IS a Phase 2 field and is the same kind of question.
     Say so if you would rather have the exact wording and I will add
     the column.
     ================================================================== */

  var wGenres = [], wAuthors = [], welcomeWired = false;

  function paintWelcomeAuthors(){
    var box = $("wauthorlist"), note = $("wauthornote");
    if (!box) return;
    box.textContent = "";
    wAuthors.forEach(function(name, i){
      box.appendChild(chip(name, function(){
        wAuthors.splice(i, 1);
        paintWelcomeAuthors();
      }));
    });
    if (note) note.textContent = wAuthors.length >= AUTHORS_MAX
      ? "Five is the limit. Remove one to add another." : "";
    var add = $("wauthoradd"), inp = $("wauthorin");
    if (add) add.disabled = wAuthors.length >= AUTHORS_MAX;
    if (inp) inp.disabled = wAuthors.length >= AUTHORS_MAX;
  }

  function addWelcomeAuthor(){
    var inp = $("wauthorin");
    if (!inp) return;
    var v = inp.value.replace(/\s+/g, " ").trim();
    if (!v || wAuthors.length >= AUTHORS_MAX) return;
    if (wAuthors.some(function(x){ return x.toLowerCase() === v.toLowerCase(); })) {
      inp.value = ""; return;
    }
    wAuthors.push(v);
    inp.value = "";
    paintWelcomeAuthors();
    inp.focus();
  }

  function wireWelcome(){
    if (welcomeWired) return;
    var box = $("wgenres");
    if (!box) return;
    welcomeWired = true;

    GENRES.forEach(function(g){
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip pickable";
      b.setAttribute("data-genre", g);
      b.setAttribute("aria-pressed", "false");
      b.textContent = g;
      b.addEventListener("click", function(){
        var i = wGenres.indexOf(g);
        if (i >= 0) wGenres.splice(i, 1); else wGenres.push(g);
        b.setAttribute("aria-pressed", i >= 0 ? "false" : "true");
      });
      box.appendChild(b);
    });

    var add = $("wauthoradd");
    if (add) add.addEventListener("click", addWelcomeAuthor);
    var inp = $("wauthorin");
    if (inp) inp.addEventListener("keydown", function(e){
      if (e.key === "Enter") { e.preventDefault(); addWelcomeAuthor(); }
    });
    var save = $("wsave");
    if (save) save.addEventListener("click", submitWelcome);
  }

  /* Whether to show the line about recommendations. Read from the
     preference just written at sign-up rather than from the checkbox,
     which by now belongs to a form that has been reset. */
  function showWelcome(optedIn){
    wireWelcome();
    var note = $("wrecsnote");
    if (note) note.hidden = !optedIn;
    wGenres = []; wAuthors = [];
    paintWelcomeAuthors();
    ["wreadt","wreada","wauthorin"].forEach(function(id){ if ($(id)) $(id).value = ""; });
    if (pickJoinRead) pickJoinRead.clear();
    if ($("wmsg")) $("wmsg").textContent = "";
    location.hash = "#welcome";
  }

  function submitWelcome(){
    var msg = $("wmsg"), save = $("wsave");
    if (!uid) { location.hash = "#blurb"; return; }

    pickJoinRead.settle();
    var rt = ($("wreadt") ? $("wreadt").value : "").trim();
    var ra = ($("wreada") ? $("wreada").value : "").trim();
    if (!rt && ra) { if (msg) msg.textContent = "That needs a title, not just an author."; return; }

    /* Nothing filled in is the same as skipping, and is allowed to be:
       the step is optional and pressing the button without answering
       should not feel like a failed form. */
    if (!wGenres.length && !wAuthors.length && !rt) { location.hash = "#blurb"; return; }

    if (save) save.disabled = true;
    if (msg) msg.textContent = "Saving…";

    coverFrom(pickJoinRead, rt, ra, null).then(function(cover){
      return saveCard({
        genres:           wGenres.length  ? wGenres.slice()  : null,
        fav_authors:      wAuthors.length ? wAuthors.slice() : null,
        reading_title:    rt || null,
        reading_author:   rt ? (ra || null) : null,
        reading_cover_id: rt ? cover : null
      });
    }).then(function(){
      if (save) save.disabled = false;
      location.hash = "#blurb";
    }, function(err){
      if (save) save.disabled = false;
      /* A failure here costs nothing anybody needs: the account exists,
         the answers were optional, and the shelf editor asks the same
         questions. So it says so and lets them past rather than
         trapping them on a screen they did not ask for. */
      if (msg) msg.textContent = failMsg(err) + " You can add these on your shelf instead.";
    });
  }

  /* ==================================================================
     Taste match  (Phase 5)

     What you and somebody else have in common, on their profile, when
     you are signed in. No score and no percentage -- deliberately.
     A number invites comparison between people, and the useful thing
     here is the overlap itself: a genre you both read is a
     conversation, "68%" is not.

     Nothing in common means the box is not drawn at all.
     ================================================================== */

  function sameBook(t, a){
    return String(t || "").trim().toLowerCase() + "\u0000" + String(a || "").trim().toLowerCase();
  }

  /* Every book a member has put their name to, reviewed or recommended,
     as a map of key -> the title as they spelled it. */
  function booksOf(id){
    var out = {};
    var row = null;
    rows.forEach(function(r){ if (r.id === id) row = r; });
    ((row && row.b.items) || []).forEach(function(it){
      if (it && it.t) out[sameBook(it.t, it.a)] = it.t;
    });
    recRows.forEach(function(r){
      if (r.user_id === id && r.title) out[sameBook(r.title, r.author)] = r.title;
    });
    return out;
  }

  function overlap(a, b){
    var lower = (b || []).map(function(x){ return String(x).toLowerCase(); });
    return (a || []).filter(function(x){ return lower.indexOf(String(x).toLowerCase()) >= 0; });
  }

  function paintTaste(theirRow){
    var box = $("utaste");
    if (!box) return;
    box.textContent = "";

    /* Signed out there is no "you", and on your own profile the answer
       is everything, which is not worth saying. */
    if (!uid || !mine || !theirRow || theirRow.id === uid) { box.hidden = true; return; }

    var genres  = overlap(mine.b.genres,  theirRow.b.genres);
    var authors = overlap(mine.b.authors, theirRow.b.authors);

    var myBooks = booksOf(uid), theirBooks = booksOf(theirRow.id);
    var shared = Object.keys(myBooks).filter(function(k){ return theirBooks[k]; })
                        .map(function(k){ return myBooks[k]; });

    if (!genres.length && !authors.length && !shared.length) { box.hidden = true; return; }
    box.hidden = false;

    var h = document.createElement("span");
    h.className = "tastehead";
    h.textContent = "What you have in common";
    box.appendChild(h);

    function line(label, items, cls){
      if (!items.length) return;
      var row = document.createElement("div");
      row.className = "tasteline";
      var l = document.createElement("span");
      l.className = "tastelabel";
      l.textContent = label;
      row.appendChild(l);
      var chips = document.createElement("div");
      chips.className = "chips" + (cls ? " " + cls : "");
      /* Capped at four. A profile is a glance, and somebody who shares
         eleven genres with you does not need all eleven listed to make
         the point. */
      items.slice(0, 4).forEach(function(x){ chips.appendChild(chip(x)); });
      if (items.length > 4) {
        var more = document.createElement("span");
        more.className = "tastemore";
        more.textContent = "and " + (items.length - 4) + " more";
        chips.appendChild(more);
      }
      row.appendChild(chips);
      box.appendChild(row);
    }

    line("Genres",  genres);
    line("Authors", authors, "quiet");
    line(shared.length === 1 ? "Book you have both read" : "Books you have both read", shared);
  }

  /* ==================================================================
     Badges  (Phase 6)

     Computed, never awarded. Every one of these is a fact already in
     the database, counted at paint time -- nothing is stored, nothing
     is granted, and there is no admin screen, because a badge somebody
     has to remember to hand out is a badge that stops being handed
     out.

     Only earned badges are drawn. A row of greyed-out things you have
     not done is a list of failures, and this is a book club.
     ================================================================== */

  var clubReads = [], haveClubReads = true;

  function loadClubReads(){
    if (!SB || !haveClubReads) return Promise.resolve();
    return SB.from("club_reads").select("user_id,month").then(function(res){
      if (res.error) {
        if (res.error.code === "42P01" || /club_reads/.test(String(res.error.message || ""))) {
          haveClubReads = false;
        }
        clubReads = [];
      } else {
        clubReads = res.data || [];
      }
      paintClubRead();
      if (VIEWING) paintUser(); else paintProfile();
    }, function(){ clubReads = []; });
  }

  /* Every month this member has voted in, so a streak can be counted.
     Separate from loadVotes(), which asks only about the open ballot:
     widening that query would make the poll depend on history it does
     not use. */
  var voteMonths = {};
  function loadVoteHistory(){
    if (!SB) return Promise.resolve();
    return SB.from("votes").select("user_id,month").then(function(res){
      voteMonths = {};
      if (res.error) return;
      (res.data || []).forEach(function(r){
        (voteMonths[r.user_id] = voteMonths[r.user_id] || []).push(r.month);
      });
    }, function(){ voteMonths = {}; });
  }

  /* The longest run of consecutive months, counting calendar gaps
     rather than list positions: January and March are two votes, not a
     streak of two. */
  function longestStreak(months){
    var ns = (months || []).map(function(m){
      var p = String(m).split("-");
      return (+p[0]) * 12 + (+p[1]) - 1;        /* months since year 0 */
    }).filter(function(n){ return isFinite(n); })
      .sort(function(a, b){ return a - b; });

    var best = 0, run = 0, prev = null;
    ns.forEach(function(n){
      if (prev === null || n !== prev) {
        run = (prev !== null && n === prev + 1) ? run + 1 : 1;
        if (run > best) best = run;
        prev = n;
      }
    });
    return best;
  }

  function badgesFor(id){
    var row = null;
    rows.forEach(function(r){ if (r.id === id) row = r; });
    var reviews = ((row && row.b.items) || []).length;
    var streak  = longestStreak(voteMonths[id]);
    var picks   = clubReads.filter(function(r){ return r.user_id === id; }).length;

    var out = [];
    /* "First review" and "5 reviews" are not exclusive on purpose:
       passing five does not undo having started. */
    if (reviews >= 1) out.push({ t: "First review",           d: "Wrote a review" });
    if (reviews >= 5) out.push({ t: "5 reviews",              d: "Wrote five reviews" });
    if (streak  >= 3) out.push({ t: "Voted 3 months running", d: "Voted in three consecutive monthly ballots" });
    if (picks   >= 3) out.push({ t: "Read 3 club picks",      d: "Read three of the club's monthly books" });
    return out;
  }

  function paintBadges(boxId, id){
    var box = $(boxId);
    if (!box) return;
    box.textContent = "";
    var list = badgesFor(id);
    box.hidden = !list.length;
    if (!list.length) return;
    list.forEach(function(b){
      var el = document.createElement("span");
      el.className = "clubbadge";
      el.textContent = b.t;
      el.title = b.d;
      box.appendChild(el);
    });
  }

  /* "I read this one", on the club book. Same shape as the
     want-to-read button: it does not go dead once pressed, it becomes
     the way to take it back. */
  function paintClubRead(){
    var row = $("sularow");
    if (!row) return;
    var old = row.querySelector(".readclub");
    if (old) old.remove();
    var month = row.getAttribute("data-month");
    if (!uid || !haveClubReads || !month) return;

    var mineRow = null;
    clubReads.forEach(function(r){ if (r.user_id === uid && r.month === month) mineRow = r; });

    var b = document.createElement("button");
    b.type = "button";
    b.className = mineRow ? "btn ghost on readclub" : "btn ghost readclub";
    b.classList.add("small");
    b.textContent = mineRow ? "you read this" : "I read this one";
    b.setAttribute("aria-pressed", mineRow ? "true" : "false");
    b.addEventListener("click", function(){
      b.disabled = true;
      var q = mineRow
        ? SB.from("club_reads").delete().eq("user_id", uid).eq("month", month)
        : SB.from("club_reads").insert({ user_id: uid, month: month });
      q.then(function(res){
        b.disabled = false;
        if (res && res.error) { revNote.textContent = failMsg(res.error); return; }
        return loadClubReads();
      }, function(err){ b.disabled = false; revNote.textContent = failMsg(err); });
    });
    row.appendChild(b);
  }

  /* ==================================================================
     The account menu, and the three dialogs
     ================================================================== */

  function closeNavMenu(){
    var pop = $("navmenu"), btn = $("navmebtn");
    if (pop) pop.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
  function toggleNavMenu(){
    var pop = $("navmenu"), btn = $("navmebtn");
    if (!pop || !btn) return;
    var open = pop.hidden;
    pop.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) { var first = pop.querySelector("a,button"); if (first) first.focus(); }
  }

  /* A dialog that can be closed the three ways people try: the close
     button, Escape, and clicking the backdrop. showModal() gives us
     Escape for free; the other two are wired here. */
  function wireBox(boxId, closeId){
    var box = $(boxId);
    if (!box) return;
    var btn = $(closeId);
    if (btn) btn.addEventListener("click", function(){ box.close(); });
    box.addEventListener("click", function(e){
      /* A click on the dialog element itself is a click on the
         backdrop: its children cover everything inside it. */
      if (e.target === box) box.close();
    });
  }

  /* ---------- the two lists of people ---------- */

  function openPeople(which){
    var box = $("peoplebox");
    if (!box || !box.showModal || !mine) return;
    var ids = which === "following"
      ? Object.keys(following)
      : (followedBy[uid] || []).slice();

    $("peopletitle").textContent = which === "following" ? "Who you follow" : "Your followers";
    var ul = $("peoplelist"), empty = $("peopleempty");
    ul.textContent = "";
    empty.hidden = ids.length > 0;
    empty.textContent = which === "following"
      ? "Nobody yet. There is a follow button under every review."
      : "Nobody yet.";

    ids.forEach(function(id){
      var row = null;
      rows.forEach(function(r){ if (r.id === id) row = r; });
      var li = document.createElement("li");

      var nm = document.createElement("span");
      nm.className = "t";
      var link = memberLink(row && row.b, row ? signature(row.b) : "A reader");
      /* The dialog has to shut, or the profile opens behind it. */
      link.addEventListener("click", function(){ box.close(); });
      nm.appendChild(link);
      li.appendChild(nm);

      var n = row ? (row.b.items || []).length : 0;
      var m = document.createElement("span");
      m.className = "m";
      m.textContent = n === 1 ? "1 review" : n + " reviews";
      li.appendChild(m);

      /* Unfollowing from the list it belongs to. Only on the list of
         people you follow -- your followers are not yours to remove. */
      if (which === "following" && uid) {
        var off = document.createElement("button");
        off.type = "button";
        off.className = "shelfoff";
        off.textContent = "unfollow";
        off.setAttribute("aria-label", "Unfollow " + (row ? signature(row.b) : "this reader"));
        off.addEventListener("click", function(){
          off.disabled = true;
          setFollow(id, false).then(function(){ openPeople(which); });
        });
        li.appendChild(off);
      }
      ul.appendChild(li);
    });
    box.showModal();
    $("peopleclose").focus();
  }

  /* ---------- edit profile ---------- */

  function openEdit(){
    var box = $("editbox");
    if (!box || !box.showModal || !mine) return;
    closeNavMenu();
    if (location.hash !== "#me") location.hash = "#me";
    cardDirty = false;
    fillCard();
    if ($("cardname"))     $("cardname").value     = mine.b.name || "";
    if ($("cardusername")) $("cardusername").value = mine.b.user || "";
    if ($("cardemail"))    $("cardemail").textContent = (user && user.email) || "";
    if ($("cardmsg"))      $("cardmsg").textContent = "";
    box.showModal();
    var f = $("cardname"); if (f) f.focus();
  }

  function whoFromHash(){
    var h = (location.hash || "").replace(/^#/, "");
    if (h.indexOf("u/") !== 0) return null;
    var raw = h.slice(2);
    try { raw = decodeURIComponent(raw); } catch(e){}
    return raw.trim().toLowerCase();
  }

  function rowForUsername(u){
    var found = null;
    rows.forEach(function(r){
      if (r.b.user && r.b.user.toLowerCase() === u) found = r;
    });
    return found;
  }

  /* A link to a member, or plain text when they have no username yet.
     Never a link to nowhere: an address that 404s under their own name
     is worse than no link. */
  function memberLink(b, text){
    var label = text || signature(b);
    if (!b || !b.user) {
      var span = document.createElement("span");
      span.textContent = label;
      return span;
    }
    var a = document.createElement("a");
    a.href = "#u/" + encodeURIComponent(b.user);
    a.textContent = label;
    return a;
  }

  function paintUser(){
    var body = $("ubody"), missing = $("umissing");
    if (!body || !missing) return;

    var u = VIEWING;
    if (!u) return;
    var loading = $("uloading");

    /* Still loading: say so, rather than "no such member", which would
       be a wrong answer confidently given. */
    if (!ready) { body.hidden = true; missing.hidden = true;
                  if (loading) loading.hidden = false; return; }
    if (loading) loading.hidden = true;

    var r = rowForUsername(u);
    if (!r) {
      body.hidden = true;
      missing.hidden = false;
      $("umissingtext").textContent = "No member goes by @" + u + ".";
      return;
    }
    missing.hidden = true;
    body.hidden = false;

    var items = r.b.items || [];
    $("uname").textContent = "@" + r.b.user;
    $("uav").textContent = (r.b.user || "?").charAt(0).toUpperCase();

    var joined = r.b.joined ? new Date(r.b.joined) : null;
    $("ujoined").textContent = joined
      ? "Member since " + joined.toLocaleDateString(undefined,
          { year:"numeric", month:"long", day:"numeric" })
      : "";

    var fol = followers[r.id] || 0;
    /* Followers first, then the light stats row. Joined with middle
       dots like every other byline on the site. */
    var line = [fol ? fol + (fol === 1 ? " follower" : " followers") : "No followers yet"]
                 .concat(statsFor(r.b, r.id));
    $("ustats").textContent = line.join(" \u00b7 ");

    paintBadges("ubadges", r.id);
    paintCard($("ucard"), r.b, r.id);
    paintTaste(r);

    /* ---------- follow, or the way back to your own shelf ---------- */
    var row = $("urow");
    row.textContent = "";
    if (uid && r.id === uid) {
      var mineLink = document.createElement("a");
      mineLink.className = "btn ghost";
      mineLink.href = "#me";
      mineLink.textContent = "This is you \u2014 go to your shelf";
      row.appendChild(mineLink);
    } else {
      var fb = followBtn(r.id);
      if (fb) {
        /* followBtn draws the small one made for a byline; on a profile
           it is the main action on the page. */
        fb.style.cssText = "";
        fb.className = following[r.id] ? "btn ghost" : "btn";
        row.appendChild(fb);
      } else if (!uid) {
        var join = document.createElement("a");
        join.className = "btn ghost";
        join.href = "#join";
        join.textContent = "Sign in to follow";
        row.appendChild(join);
      }
    }

    /* ---------- their shelf ---------- */
    $("ucount").textContent = items.length
      ? items.length + (items.length === 1 ? " review" : " reviews")
      : "";
    $("uempty").hidden = items.length > 0;

    /* Their shelf, same three tabs. See paintShelfOne(). */
    paintShelfTabs();

    paintRecsOf(r.id, "urecs", "ureccount", null, "urecwrap");
    $("urechead").textContent = recsHeading(r.b, false);

    /* ---------- who they follow ----------
       Read from the same follows table everyone can read. Only the
       people they follow who have a username are linked; the rest are
       named, because a shelf without a username has no address. */
    paintTheirFollows(r.id);
  }

  /* paintUser runs more than once for one page -- when the shelves
     land, when the follows land, when realtime brings a change. Each
     run starts this request, and clearing the list before the request
     does not stop an earlier answer appending to it afterwards, which
     is how the same reader appeared twice. Only the newest request may
     paint, and it clears the list itself, at the moment it does. */
  var folSeq = 0;

  function paintTheirFollows(id){
    var wrap = $("ufolwrap"), ul = $("ufollowing"), count = $("ufolcount");
    if (!wrap || !ul) return;

    var mine = ++folSeq;
    var asked = VIEWING;

    SB.from("follows").select("followee_id").eq("follower_id", id).then(function(res){
      if (mine !== folSeq || asked !== VIEWING) return;   /* a newer one won */
      ul.textContent = "";
      if (res.error || !res.data || !res.data.length) { wrap.hidden = true; return; }
      var ids = res.data.map(function(x){ return x.followee_id; });
      wrap.hidden = false;
      count.textContent = ids.length + (ids.length === 1 ? " reader" : " readers");
      ids.forEach(function(fid){
        var row = null;
        rows.forEach(function(x){ if (x.id === fid) row = x; });
        var li = document.createElement("li");
        var nm = document.createElement("span");
        nm.className = "t";
        nm.appendChild(memberLink(row && row.b, row ? signature(row.b) : "A reader"));
        li.appendChild(nm);
        var n = row ? (row.b.items || []).length : 0;
        var m = document.createElement("span");
        m.className = "m";
        m.textContent = n === 1 ? "1 review" : n + " reviews";
        li.appendChild(m);
        ul.appendChild(li);
      });
    }, function(){});
  }

  window.addEventListener("hashchange", function(){
    VIEWING = whoFromHash();
    if (VIEWING) paintUser();
  });
  VIEWING = whoFromHash();

  function paintProfile(){
    var guest = $("meguest"), body = $("mebody");
    if (!guest || !body) return;                 /* page not on this build */

    /* "join" until you are a member, then your face. Which of the two is
       shown follows the SESSION, not the shelf. */
    var inNav = !!uid;
    var navJoin = $("navjoin"), navMe = $("navme");
    if (navJoin) navJoin.hidden = inNav;
    if (navMe)   navMe.hidden   = !inNav;
    if (!inNav) closeNavMenu();

    var signedIn = !!(uid && mine);
    guest.hidden = signedIn;
    body.hidden  = !signedIn;
    if (!signedIn) return;

    var name = mine.b.name || "You";
    var items = mine.b.items || [];

    /* ---- 1. the header ---- */
    $("pname").textContent   = name;
    $("phandle").textContent = mine.b.user ? "@" + mine.b.user : "";
    $("pav").textContent     = name.trim().charAt(0).toUpperCase() || "?";

    var joined = mine.b.joined ? new Date(mine.b.joined) : null;
    $("pjoined").textContent = joined
      ? "Member since " + joined.toLocaleDateString(undefined,
          { year:"numeric", month:"long", day:"numeric" })
      : "";

    paintBadges("pbadges", uid);
    paintCard($("pcard"), mine.b, uid, true);   /* true: books shown separately */
    paintStatline();
    fillCard();

    /* ---- 2. the two books, on their own ---- */
    var two = $("ptwobooks"), box = $("pbooks");
    if (two && box) {
      box.textContent = "";
      if (mine.b.reading) box.appendChild(cardBook("Reading now", mine.b.reading));
      if (mine.b.starter) box.appendChild(cardBook("The book that made me a reader", mine.b.starter));
      two.hidden = !(mine.b.reading || mine.b.starter);
    }

    /* ---- 3. the shelf ---- */
    $("pcount").textContent = items.length === 0 ? ""
      : items.length + (items.length === 1 ? " review" : " reviews");
    $("pempty").hidden = true;
    paintShelfTabs();

    /* ---- 4. from people you follow ---- */
    paintFeed(uid);
  }

  /* One line: reviews, recs, following, followers. The last two are
     buttons because they open the lists; the first two are text because
     there is nothing behind them. */
  function paintStatline(){
    var el = $("pstats");
    if (!el || !mine) return;
    el.textContent = "";
    var items = mine.b.items || [];
    var recs = recRows.filter(function(r){ return r.user_id === uid; }).length;
    var fing = Object.keys(following).length;
    var fans = (followedBy[uid] || []).length;

    function text(n, one, many){
      var sp = document.createElement("span");
      sp.textContent = n + " " + (n === 1 ? one : many);
      return sp;
    }
    function link(n, one, many, which){
      var b = document.createElement("button");
      b.type = "button";
      b.className = "statlink";
      b.textContent = n + " " + (n === 1 ? one : many);
      b.addEventListener("click", function(){ openPeople(which); });
      return b;
    }
    var parts = [ text(items.length, "review", "reviews"),
                  text(recs, "rec", "recs"),
                  link(fing, "following", "following", "following"),
                  link(fans, "follower", "followers", "followers") ];
    parts.forEach(function(n, i){
      if (i) el.appendChild(document.createTextNode(" \u00b7 "));
      el.appendChild(n);
    });
  }


  /* ---------- shelf state ---------- */
  function showOnly(el){
    [loadEl,guestEl,acctCta,acctForm,composer].forEach(function(n){ if(n) n.hidden = (n!==el); });
  }

  function paintShelf(){
    paintProfile();                 /* same data, the other view of it */
    if(!ready){ showOnly(loadEl); return; }
    if(!db || !uid){
      guestText.textContent="This is where all your book reviews and recommendations will appear. You need to be signed in.";
      showOnly(guestEl); return;
    }
    if(canWrite===false){
      guestText.textContent="You can read every shelf, but this link was shared with you read-only, so you can't add to one. Ask whoever sent it to bump you up to Contributor and your shelf will show up here.";
      showOnly(guestEl); return;
    }
    /* An account from before usernames existed has reviews on the wall
       signed with a name it never chose for that job. It is sent here
       once, to pick one, rather than having one invented for it. */
    if(mine && !mine.b.user && !editingName){
      aName.value = mine.b.name || "";
      if(aUser) aUser.value = "";
      acctText.textContent="Blurb uses usernames on reviews now. Pick one and it goes on everything you have written.";
      acctBtn.textContent="Save";
      showOnly(acctForm);
      return;
    }
    if(mine && !editingName){
      showOnly(composer);
      meName.textContent = signature(mine.b);
      var n=(mine.b.items||[]).length;
      meCount.textContent = n===0 ? "Nothing on it yet."
        : n + (n===1 ? " review" : " reviews") + " on your shelf.";
    } else if(editingName){
      showOnly(acctForm);          /* "change name" from the composer */
    } else {
      /* signed in, but no shelf row yet: let them open one right here */
      acctText.textContent="One last thing \u2014 a name, and the username the club sees on your reviews.";
      acctBtn.textContent="Open my shelf";
      showOnly(acctForm);
    }
  }

  /* ---------- the wall ---------- */
  function render(){
    var all=[];
    rows.forEach(function(r){
      var items=(r.b && r.b.items) || [];
      if(!items.length) return;
      items.forEach(function(it){
        if(it && typeof it==="object") all.push({uid:r.id, b:r.b, it:it});
      });
    });
    all.sort(function(a,b){ return (b.it.at||0)-(a.it.at||0); });

    var ids=[];
    all.forEach(function(r){ if(ids.indexOf(r.uid)<0) ids.push(r.uid); });

    /* One card, two homes. The wall on #reviews shows every review in
       full; Beyond the Blurb shows this same card for the newest one
       only, clipped and faded under a button. Building them from one
       function is the point -- a teaser rendered by a second copy of
       this code is a teaser of something nobody will see. */
    var buildCard=function(r, ps){
      var card=document.createElement("article");
      card.className="card minw stack";
      card.style.gap="11px";

      var rt=null;
      if(r.it.s){
        rt=document.createElement("span");
        rt.className="rating";
        fillRating(rt, r.it.s);
      }

      var h=document.createElement("h3");
      h.className="h3";
      h.textContent = (r.it.t||"Untitled") + (r.it.a ? " \u2014 " + r.it.a : "");

      var p=document.createElement("p");
      p.textContent = r.it.b || "";

      /* The jacket, the stars and the title travel together; the review
         itself runs full width underneath, where it has room to be read. */
      card.appendChild(bookRow(r.it, [rt, h]));
      card.appendChild(p);

      var by=document.createElement("div");
      by.className="byline";
      var prof = ps && ps[r.uid];
      if(prof && prof.avatarUrl){
        var img=document.createElement("img");
        img.src=prof.avatarUrl; img.alt=""; img.width=34; img.height=34;
        by.appendChild(img);
      }
      var nm=document.createElement("span");
      nm.style.fontWeight = "800";
      nm.style.color = "var(--ink-deep)";
      nm.appendChild(document.createTextNode("\u2014 "));
      nm.appendChild(memberLink(r.b));
      by.appendChild(nm);

      var ac = agreeCount(r.it);
      if (ac) by.appendChild(ac);

      /* Said out loud rather than hidden. A review that changed after
         people read it should admit as much. */
      if(r.it.ed){
        var edm=document.createElement("span");
        edm.className="muted";
        edm.style.fontSize=".82rem";
        edm.textContent="edited";
        by.appendChild(edm);
      }

      /* Nothing else. A card on the wall says what the book is, what
         somebody thought and who they are, and the only thing to do
         with it is read it. Following lives on the member's own page,
         a click away through their name; editing and removing live on
         your own shelf, where the thing being changed is yours. */
      card.appendChild(by);
      return card;
    };

    var paint=function(ps){
      box.textContent="";
      all.forEach(function(r){ box.appendChild(buildCard(r, ps)); });
      wireWall(box, ps, all);

      var allEmpty = $("allempty"), allCount = $("allcount");
      if(allEmpty) allEmpty.hidden = all.length>0;
      if(allCount) allCount.textContent = all.length
        ? all.length + (all.length===1 ? " review" : " reviews") + " across " + ids.length +
          (ids.length===1 ? " shelf" : " shelves")
        : "";

      /* ---------- the taste of it, on Beyond the Blurb ---------- */
      var latest = $("latest");
      if(latest){
        latest.textContent = "";
        if(all.length){
          var tease = all.slice(0, TEASE_SHOWN);
          tease.forEach(function(t){
            var c = buildCard(t, ps);
            c.classList.add("teasecard");
            latest.appendChild(c);
          });

          /* Wired exactly like the wall, so a card here opens the
             review. Until now this was the one place on the site where
             a review could be read but not opened, which meant the
             thumbs up -- which lives inside the opened review -- could
             be seen here and never pressed. */
          wireWall(latest, ps, tease);

          /* Three lines of the review, not half the card. Halving the
             card measured the wrong thing: the jacket and the title
             are a fixed lump at the top, so on a wide screen where the
             review runs to two lines, half the card was the lump and
             the review never appeared at all.

             Clamping the words means the book, the stars and the
             opening of the review always show, at any width. The last
             line fades only when there is more behind it. */
          /* Marked by markCut() once the page is actually on screen;
             measuring it here would measure a hidden element. */

          var go = document.createElement("a");
          go.className = "btn";
          go.href = "#reviews";
          go.textContent = all.length>1
            ? "Go to reviews \u2014 " + all.length + " in all"
            : "Go to reviews";
          var row = document.createElement("div");
          row.className = "row";
          row.appendChild(go);
          latest.appendChild(row);
        }
      }

      revEmpty.hidden = all.length>0;
      revCount.textContent = all.length
        ? "The newest of " + all.length + (all.length===1 ? " review" : " reviews") +
          " across " + ids.length + (ids.length===1 ? " shelf" : " shelves")
        : "";
    };

    if(user && ids.length && typeof user.profiles === "function"){
      user.profiles(ids).then(paint, function(){ paint(null); });
    } else {
      paint(null);     /* the shelf name carries the byline */
    }
  }

  /* A "read more" only where there is something left to read. Measured
     after the cards are in the page, because nothing has a height
     before that -- and only on the wall, where the cards are clipped
     to one size on purpose. */
  /* Is there more text than the clamp is showing? scrollHeight alone
     cannot be trusted on a -webkit-box: sometimes it grows past the
     clamp and sometimes it reports exactly the clamped height, which
     silently answers "no" for a review that is plainly cut. Lifting
     the clamp for one measurement and putting it straight back is
     slower and right. */
  function textIsCut(p){
    if (!p) return false;
    var shown = p.clientHeight;
    var had = p.style.webkitLineClamp;
    p.style.webkitLineClamp = "unset";
    var full = p.scrollHeight;
    p.style.webkitLineClamp = had;
    return full > shown + 2;
  }

  /* ---------- a review, in full ----------
     Opening the card in place made the wall jump and pushed every
     other card down the page, which is the opposite of what a grid of
     one size is for. The review opens over the top instead and the
     wall stays exactly where it was. */
  var readFrom = null;          /* what to give focus back to */

  function openReview(r, ps){
    var box = $("readbox");
    if (!box || !box.showModal) return false;

    $("readtitle").textContent = (r.it.t || "Untitled") + (r.it.a ? " \u2014 " + r.it.a : "");

    var body = $("readbody");
    body.textContent = "";

    var head = document.createElement("div");
    head.className = "byline";
    if (r.it.s) {
      var rt = document.createElement("span");
      rt.className = "rating";
      fillRating(rt, r.it.s);
      head.appendChild(rt);
    }
    var nm = document.createElement("span");
    nm.style.fontWeight = "800";
    nm.style.color = "var(--ink-deep)";
    nm.appendChild(document.createTextNode("\u2014 "));
    nm.appendChild(memberLink(r.b));
    head.appendChild(nm);
    if (r.it.at) {
      var when = document.createElement("span");
      when.className = "muted";
      when.textContent = new Date(r.it.at).toLocaleDateString(undefined,
        { year:"numeric", month:"short", day:"numeric" }) + (r.it.ed ? " \u00b7 edited" : "");
      head.appendChild(when);
    }

    /* The jacket beside the words, the same shape the card uses. */
    body.appendChild(bookRow(r.it, [head]));

    var p = document.createElement("p");
    p.textContent = r.it.b || "";
    body.appendChild(p);

    /* The want-to-read button lives HERE rather than on the card.

       The brief asked for it on review cards. The cards were
       deliberately stripped back earlier -- follow, edit and remove all
       taken off, leaving a book, an opinion, a name and "read more" --
       and putting a button back on them would undo that on purpose.

       Opening a review is already the act of taking an interest in the
       book, so this is where the offer belongs. Same button, one click
       further in, and the wall stays quiet. */
    var agree = agreeBtn(r);
    var want  = wantBtn(r.it.t, r.it.a, r.it.c);
    if (agree || want) {
      var wrow = document.createElement("div");
      wrow.className = "row";
      if (agree) wrow.appendChild(agree);
      if (want)  wrow.appendChild(want);
      body.appendChild(wrow);
    }

    readFrom = document.activeElement;
    box.showModal();
    $("readclose").focus();
    return true;
  }

  /* ------------------------------------------------------------------
     A recommendation, opened from the shelf.

     The reason used to be printed under the cover in the grid: four
     lines of somebody's sentence, clamped, ending mid-word in an
     ellipsis that could be finished nowhere. A shelf is a row of
     jackets you recognise before you read it, and a paragraph on one
     card and nothing on the next three made it read as ragged. So the
     sentence moved in here, where it has room, and the jacket became
     the way to it.

     Same dialog as a review, because it is the same act: looking
     closer at one book on a shelf.

     It also carries the two things the grid never had room for. On
     somebody else's shelf, the way to put their recommendation on
     your own. On yours, the way to take one back -- which until now
     could only be done from the list on a profile page, which is not
     where the book is.

     Four recommendations in thirty-one carry a reason. The rest open
     to a jacket, a name, a date and the buttons, and say nothing
     where there is nothing to say: printing "no reason given" on the
     other twenty-seven would be filling a page with its own silence.
     ------------------------------------------------------------------ */
  function openRec(bk, mine, who){
    var box = $("readbox");
    if (!box || !box.showModal) return false;

    $("readtitle").textContent = (bk.t || "Untitled") + (bk.a ? " \u2014 " + bk.a : "");

    var body = $("readbody");
    body.textContent = "";

    /* Who is speaking, so the reason has somebody behind it. On your
       own shelf that line is left off -- you know who recommended it
       -- and the date stands in its place. */
    var said = [];
    if (!mine) {
      var row = null;
      rows.forEach(function(r){ if (r.id === who) row = r; });
      var by = document.createElement("span");
      by.style.fontWeight = "800";
      by.style.color = "var(--ink-deep)";
      by.appendChild(document.createTextNode("recommended by "));
      var link = memberLink(row && row.b);
      /* Going to their profile has to shut this first, or the page
         opens behind a dialog that is still over the top of it. */
      link.addEventListener("click", function(){ box.close(); });
      by.appendChild(link);
      said.push(by);
    }
    if (bk.at) {
      var when = document.createElement("span");
      when.className = "muted";
      when.textContent = new Date(bk.at).toLocaleDateString(undefined,
        { year:"numeric", month:"short", day:"numeric" });
      said.push(when);
    }
    body.appendChild(bookRow(bk, [said.length ? wrapSaid(said) : null]));

    /* The reason itself. textContent and never innerHTML: this is the
       one field on the site where a member writes a sentence that is
       then shown to everybody else. */
    if (bk.why) {
      var p = document.createElement("p");
      p.textContent = bk.why;
      body.appendChild(p);
    }

    var acts = document.createElement("div");
    acts.className = "row";

    if (mine && bk.recId) {
      var off = document.createElement("button");
      off.type = "button";
      off.className = "btn ghost small";
      off.textContent = "remove from your recs";
      off.setAttribute("aria-label", "Remove " + (bk.t || "this book") + " from your recommendations");
      off.addEventListener("click", function(){
        /* Shut it first. unrecommend() repaints the shelf underneath,
           and a dialog left open over a book that is no longer on it
           is a dialog about nothing. */
        off.disabled = true;
        box.close();
        unrecommend(bk.recId);
      });
      acts.appendChild(off);
    } else if (!mine) {
      var add = addRecBtn(bk.t, bk.a, bk.c);
      if (add) acts.appendChild(add);
    }

    /* Returns null for a book you have already put your name to, so
       this is only ever offered for one that is genuinely new to you. */
    var want = wantBtn(bk.t, bk.a, bk.c);
    if (want) acts.appendChild(want);

    if (acts.childNodes.length) body.appendChild(acts);

    readFrom = document.activeElement;
    box.showModal();
    $("readclose").focus();
    return true;
  }

  /* bookRow() takes a list of nodes for the column beside the jacket
     and stacks them; the byline wants them on one line, the way a
     review's does. */
  function wrapSaid(parts){
    var line = document.createElement("div");
    line.className = "byline";
    parts.forEach(function(n){ line.appendChild(n); });
    return line;
  }

  (function(){
    var box = $("readbox");
    if (!box) return;
    var close = $("readclose");
    if (close) close.addEventListener("click", function(){ box.close(); });
    /* Clicking the dark outside it. A <dialog> reports those clicks as
       landing on the dialog itself, so the only way to tell is whether
       the point was inside its box. */
    box.addEventListener("click", function(e){
      if (e.target !== box) return;
      var r = box.getBoundingClientRect();
      var inside = e.clientX >= r.left && e.clientX <= r.right &&
                   e.clientY >= r.top  && e.clientY <= r.bottom;
      if (!inside) box.close();
    });
    box.addEventListener("close", function(){
      if (readFrom && readFrom.focus) { try { readFrom.focus(); } catch(e){} }
      readFrom = null;
    });
  })();

  function wireWall(box, ps, all){
    [].forEach.call(box.querySelectorAll("article"), function(card, ix){
      var r = all && all[ix];
      if (!r) return;

      /* Kept on the element so the pass below can find its review
         again without re-deriving which card is which. */
      card.__review = r;
      card.__ps = ps;

      /* The card is the thing people press. Hiding that behind a small
         word in the corner meant clicking a review did nothing, which
         is what a card of text with nothing to press looks like. */
      card.style.cursor = "pointer";
      card.addEventListener("click", function(e){
        /* Everything else on the card is its own control -- follow,
           edit, remove, the username -- and those come first. */
        if (e.target.closest && e.target.closest("button, a")) return;
        openReview(r, ps);
      });
    });
    markCut();
  }

  /* Which reviews are cut, and so which need a way in from the
     keyboard. Separate from wiring the cards because it has to run
     again later: a hidden page has no heights, every element measures
     zero, and a wall painted while Reviews was not on screen would
     decide that nothing was cut. Which is exactly what happened. */
  function markCut(){
    /* #pfeed joins the wall and the teaser: every place a review is
       printed on a page rather than opened in the dialog. */
    [].forEach.call(document.querySelectorAll("#reviews article, #latest article, #pfeed article"), function(card){
      var para = card.querySelector("p");
      if (!para || !card.offsetParent) return;        /* not on screen yet */

      var old = card.querySelector(".readit");
      var cut = textIsCut(para);

      if (card.parentNode && card.parentNode.id === "latest") {
        card.classList.toggle("teasecut", cut);
        return;                                       /* the teaser has its own way in */
      }

      if (!cut) { if (old && old.parentNode) old.parentNode.removeChild(old); return; }
      if (old) return;

      var b = document.createElement("button");
      b.type = "button";
      b.className = "xbtn readit";
      b.textContent = "read more";
      b.addEventListener("click", function(){ openReview(card.__review, card.__ps); });
      var by = card.querySelector(".byline");
      (by || card).appendChild(b);
    });
  }

  /* Arriving at a page is the moment its cards first have a size. */
  window.addEventListener("hashchange", function(){ setTimeout(markCut, 0); });

  /* ---------- writes ---------- */
  function myDoc(){ return db.doc("reviews/" + uid); }

  function failMsg(err){
    var c = String((err && (err.code || err.status)) || "");
    var m = String((err && err.message) || "").toLowerCase();
    if(c==="signed_out") return "You\u2019re signed out. Sign in and try again.";
    if(c==="42501" || m.indexOf("row-level security")>=0)
      return "You can read every shelf, but you can only write to your own.";
    /* Two different unique indexes reach this line, so the message has
       to look at which one -- "that name is taken" on a duplicate
       recommendation would be nonsense. */
    if(c==="23505" || m.indexOf("duplicate key")>=0){
      if(m.indexOf("username")>=0) return "That username is taken. Try another.";
      if(m.indexOf("recommendations")>=0) return "You have already recommended that one.";
      return "That one is already there.";
    }
    if(c==="23514" && m.indexOf("username")>=0)
      return "A username is 3 to 20 characters: letters, numbers and underscores.";
    if(c==="23514" || m.indexOf("check constraint")>=0)
      return "The shelf is full. Take something down to make room.";
    if(c==="429" || m.indexOf("too many")>=0)
      return "Easy \u2014 that\u2019s a lot of saving at once. Give it a second.";
    if(m.indexOf("failed to fetch")>=0 || m.indexOf("network")>=0)
      return "No connection to the club\u2019s database. Check your network and try again.";
    return "That didn\u2019t save. Try again in a moment.";
  }

  function authMsg(err){
    var m = String((err && err.message) || "").toLowerCase();
    if(m.indexOf("invalid login")>=0 || m.indexOf("invalid credentials")>=0)
      return "That email address and password don\u2019t match.";
    if(m.indexOf("already registered")>=0 || m.indexOf("already been registered")>=0)
      return "There is already an account with that address \u2014 sign in instead.";
    if(m.indexOf("password")>=0 && m.indexOf("least")>=0)
      return "Passwords need at least six characters.";
    if(m.indexOf("confirm")>=0)
      return "Check your email for the confirmation link, then come back and sign in.";
    if(m.indexOf("rate")>=0 || m.indexOf("too many")>=0)
      return "Too many tries. Wait a minute and go again.";
    return "That didn\u2019t work. Try again in a moment.";
  }

  acctForm.addEventListener("submit",function(e){
    e.preventDefault();
    if(busy || !db || !uid) return;
    var nm=aName.value.trim();
    var un=(aUser ? aUser.value : "").trim().toLowerCase();
    if(!nm){ acctMsg.textContent="Pick a name first."; aName.focus(); return; }
    if(!un){ acctMsg.textContent="Pick a username first; it is what the club sees on your reviews."; if(aUser) aUser.focus(); return; }
    if(!UNAME.test(un)){ acctMsg.textContent="A username is 3 to 20 characters: letters, numbers and underscores."; if(aUser) aUser.focus(); return; }
    busy=true; acctBtn.disabled=true;
    acctMsg.textContent = mine ? "Changing it…" : "Making your shelf…";
    var body={ name:nm, username:un, items:(mine && mine.b.items) || [],
               joined:(mine && mine.b.joined) || Date.now() };
    myDoc().set(body).then(function(){
      acctMsg.textContent=""; editingName=false; paintShelf();
    },function(err){
      acctMsg.textContent=failMsg(err);
    }).then(function(){ busy=false; acctBtn.disabled=false; });
  });

  $("rename").addEventListener("click",function(){
    editingName=true;
    aName.value = (mine && mine.b.name) || "";
    if(aUser) aUser.value = (mine && mine.b.user) || "";
    acctText.textContent="Change what the club sees. Everything already on your shelf gets the new details.";
    acctBtn.textContent="Save it";
    acctMsg.textContent="";
    showOnly(acctForm);
    aName.focus();
  });

  /* ---------- joining ----------
     The Join page is where an account is made now; the shelf on Beyond the
     Blurb only points at it. */
  var joinForm=$("joinform"), joinMsg=$("joinmsg"), joinBtn=$("joinbtn");
  var EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  /* The same shape the database checks in shelves_username_shape. Two
     copies of one rule, which is a thing worth avoiding -- but the
     alternative is a round trip to be told the obvious, and the
     database keeps the last word either way. */
  var UNAME=/^[a-z0-9_]{3,20}$/;

  function joinInput(){
    var g=function(id){ var el=$(id); return el ? el.value.trim() : ""; };
    var pwEl=$("jpass");
    var okEl=$("jmail");
    var v={ nm:g("jname"), un:g("jusername").toLowerCase(), em:g("jemail"),
            pw:(pwEl ? pwEl.value : ""),
            ok:!!(okEl && okEl.checked) };
    if(!v.nm){ joinMsg.textContent="Your name first."; $("jname").focus(); return null; }
    if(!v.un){ joinMsg.textContent="Pick a username \u2014 it is what the club sees on your reviews."; $("jusername").focus(); return null; }
    if(!UNAME.test(v.un)){ joinMsg.textContent="A username is 3 to 20 characters: letters, numbers and underscores."; $("jusername").focus(); return null; }
    if(!EMAIL.test(v.em)){ joinMsg.textContent="That email address doesn\u2019t look right."; $("jemail").focus(); return null; }
    if(v.pw.length<6){ joinMsg.textContent="Pick a password of at least six characters."; pwEl.focus(); return null; }
    return v;
  }

  /* Joining makes a real account: an address and a password held by the
     club's database, and a shelf row of their own to write on. */
  if(joinForm) joinForm.addEventListener("submit",function(e){
    e.preventDefault();
    var v=joinInput();
    if(!v || busy) return;
    if(!SB){ joinMsg.textContent="The club\u2019s database isn\u2019t connected yet, so joining is off for the moment."; return; }
    busy=true; if(joinBtn) joinBtn.disabled=true;
    joinMsg.textContent="Setting you up\u2026";

    var full=v.nm;
    /* email_ok rides along in the metadata because member_prefs cannot
       be written without a session, and with email confirmation on there
       is no session until they come back from their inbox. provision()
       below is what turns this into a real row. */
    SB.auth.signUp({ email:v.em, password:v.pw,
                     options:{ data:{ name:full, username:v.un, email_ok:v.ok } } })
      .then(function(res){
        if(res.error) return Promise.reject({ auth:res.error });
        if(!res.data || !res.data.session){
          joinMsg.textContent="Almost there \u2014 check your email for the confirmation link, then come back and sign in.";
          return null;
        }
        adopt(res.data.session);
        return SB.from("shelves")
          .upsert({ user_id:uid, name:full, username:v.un, items:[] },
                  { onConflict:"user_id" })
          .then(function(r2){
            if(r2.error) return Promise.reject(r2.error);
            /* Their mailing preference lives in its own table, so that a
               shelf — which everyone can read — never carries it. Failing
               to record it must not cost them their account, so this is
               deliberately not part of the chain above: the worst case is
               that nobody emails them, which is the safe way to be wrong. */
            SB.from("member_prefs").upsert({
              user_id: uid,
              email_ok: v.ok,
              email_ok_at: (v.ok ? new Date().toISOString() : null)
            }, { onConflict:"user_id" }).then(null, function(){});
            return refresh();
          })
          .then(function(){
            joinMsg.textContent="You\u2019re in.";
            var optedIn = v.ok;
            joinForm.reset();
            editingName=false;
            /* One optional step before the books. Phase 4. */
            setTimeout(function(){ showWelcome(optedIn); }, 600);
          });
      })
      .then(null,function(err){
        joinMsg.textContent = (err && err.auth) ? authMsg(err.auth) : failMsg(err);
      })
      .then(function(){ busy=false; if(joinBtn) joinBtn.disabled=false; });
  });

  /* ---------- changing your mind, after the fact ----------
     Which of your own reviews the composer is currently standing in
     for. Null means it is writing a new one. */
  var editingReview = null;

  function composerMode(){
    var cancel = $("vcancel");
    if (editingReview) {
      vSubmit.textContent = "Save the changes";
      if (cancel) cancel.hidden = false;
    } else {
      vSubmit.textContent = "Put it on the shelf";
      if (cancel) cancel.hidden = true;
    }
  }

  function editReview(itemId){
    if (!mine) return;
    var it = null;
    (mine.b.items || []).forEach(function(x){ if (x && x.id === itemId) it = x; });
    if (!it) return;

    editingReview = itemId;
    vTitle.value  = it.t || "";
    vAuthor.value = it.a || "";
    vBody.value   = it.b || "";
    setStars(parseFloat(it.s) || 0);

    /* Keep the jacket it already had rather than looking it up again:
       the writer chose it once, possibly rejecting others to get it. */
    pickReview.hold(it.c || null);

    composerMode();
    showComposerTab("review");
    revMsg.textContent = "";
    location.hash = "#blurb";
    setTimeout(function(){ vTitle.focus(); vTitle.scrollIntoView({block:"center"}); }, 120);
  }

  function stopEditing(){
    editingReview = null;
    revForm.reset(); setStars(0);
    pickReview.clear();
    composerMode();
    revMsg.textContent = "";
  }

  if ($("vcancel")) $("vcancel").addEventListener("click", stopEditing);

  revForm.addEventListener("submit",function(e){
    e.preventDefault();
    if(busy || !db || !uid || !mine) return;
    /* Enter in a field submits without blurring it, so an outstanding
       match would still be unapplied here and the words saved would not
       be the words on screen. */
    pickReview.settle();
    var t=vTitle.value.trim(), a=vAuthor.value.trim(), b=vBody.value.trim();
    if(!t){ revMsg.textContent="Which book?"; vTitle.focus(); return; }
    if(!stars){ revMsg.textContent="Give it a number of stars too."; starBtns[0].focus(); return; }
    if(!b){ revMsg.textContent="Any length of review is fine, from one-liners, to bullet points, to a detailed analysis."; vBody.focus(); return; }

    var items=((mine.b.items)||[]).slice();
    var saving = editingReview;
    var ix = -1;
    if (saving) items.forEach(function(x, k){ if (x && x.id === saving) ix = k; });

    if (saving && ix < 0) {
      /* It went while the form was open -- taken down here or on
         another device. Saying so beats quietly adding it back. */
      revMsg.textContent = "That review is no longer on your shelf. Press Put it on the shelf to post this as a new one.";
      editingReview = null; composerMode();
      return;
    }

    var item;
    if (saving) {
      /* The same row, edited. It keeps its id and its original date, so
         a typo fixed in March does not jump the book to the top of
         every wall as though it were just read. */
      item = items[ix];
      item.t = t; item.a = a; item.s = stars; item.b = b;
      item.ed = Date.now();
      var cv = pickReview.cover();
      if (cv) item.c = cv; else delete item.c;
    } else {
      item = { id: Date.now().toString(36)+Math.random().toString(36).slice(2,8),
               t:t, a:a, s:stars, b:b, at:Date.now() };
      /* Only when there is one. Every shelf shares a 60-item cap and one
         jsonb column, so an explicit null on every book with no jacket
         would be paid for forever. */
      if(pickReview.cover()) item.c = pickReview.cover();
      items.unshift(item);
      if(items.length>MAX_PER_SHELF) items.length=MAX_PER_SHELF;
    }

    busy=true; vSubmit.disabled=true;
    revMsg.textContent = saving ? "Saving…" : "Shelving it…";
    myDoc().set({ name:mine.b.name, items:items, joined:mine.b.joined||Date.now() })
      .then(function(){
        var said = saving ? "Changed." : "Up it goes.";
        stopEditing();
        revMsg.textContent = said;
        setTimeout(function(){ if(revMsg.textContent===said) revMsg.textContent=""; },4000);
      },function(err){
        revMsg.textContent=failMsg(err);
      }).then(function(){ busy=false; vSubmit.disabled=false; });
  });

  /* The five. Each pair of fields gets the same box and the same
     bargain; nothing below here knows how the lookup works.

     loose:true on four of them is the older, more forgiving search --
     it drops the author and asks again when an author-qualified search
     comes back empty. The review composer is the one that does not,
     because there the author is usually right and a second, vaguer
     answer is worse than none. */
  var pickReview = bookPicker({
    title: vTitle, author: vAuthor, box: $("coverpick"),
    label: $("coverwhat"), list: $("covermatches"), mine: $("covermine"), more: $("covermore"),
  });
  var pickRec = bookPicker({
    title: $("rtitle"), author: $("rauthor"), box: $("recpick"),
    label: $("recwhat"), list: $("recmatches"), mine: $("recmine"), more: $("recmore"), loose: true,
  });
  var pickJoinRead = bookPicker({
    title: $("wreadt"), author: $("wreada"), box: $("wreadpick"),
    label: $("wreadwhat"), list: $("wreadmatches"), mine: $("wreadmine"), more: $("wreadmore"), loose: true,
  });
  var pickCardRead = bookPicker({
    title: $("cardreadt"), author: $("cardreada"), box: $("cardreadpick"),
    label: $("cardreadwhat"), list: $("cardreadmatches"), mine: $("cardreadmine"), more: $("cardreadmore"), loose: true,
  });
  var pickCardStart = bookPicker({
    title: $("cardstartt"), author: $("cardstarta"), box: $("cardstartpick"),
    label: $("cardstartwhat"), list: $("cardstartmatches"), mine: $("cardstartmine"), more: $("cardstartmore"), loose: true,
  });

  function removeItem(ownerUid, itemId){
    if(busy || !db) return;
    var row=null;
    rows.forEach(function(r){ if(r.id===ownerUid) row=r; });
    if(!row) return;
    var items=((row.b.items)||[]).filter(function(x){ return x && x.id!==itemId; });
    busy=true;
    db.doc("reviews/"+ownerUid)
      .set({ name:row.b.name, items:items, joined:row.b.joined||Date.now() })
      .then(null,function(err){ revNote.textContent=failMsg(err); })
      .then(function(){ busy=false; });
  }

  /* ====================================================================
     Shelves, members and reviews, kept in the club's own database.
     Identity is an email address and a password; the table holds one row
     per member. Everybody reads every shelf, each member writes only
     their own, and a club admin can tidy up. The table and the access
     rules that enforce that are in supabase/schema.sql in this repo.
     ==================================================================== */
  var CFG = window.BLURB_SUPABASE || {};
  var SB  = null;
  try {
    if (CFG.url && CFG.anonKey && window.supabase && window.supabase.createClient) {
      SB = window.supabase.createClient(CFG.url, CFG.anonKey);
    }
  } catch (e) { SB = null; }

  if (meAv) meAv.remove();          /* the shelf name carries the byline */

  if (!SB) {
    /* Nothing to sign in to yet. Say so, rather than showing forms that
       quietly throw away what someone writes. */
    ready = true;
    guestText.textContent = "The shelves aren\u2019t connected to the club\u2019s database yet, so there is nothing to sign in to. Everything else on the site works.";
    showOnly(guestEl);
    revNote.textContent = "Shelves are offline while the database is being set up.";
    render();
    return;
  }

  /* ---------- who is looking ---------- */
  function adopt(session){
    user     = (session && session.user) || null;
    uid      = user ? user.id : null;
    canWrite = !!user;
  }

  /* ---------- the shelf a confirmed member comes back to ----------

     Signing up and arriving are two different moments once email
     confirmation is on. The join form writes the shelf itself when
     Supabase hands back a session on the spot; when it does not, the
     browser that eventually carries the confirmation link has never
     seen that form and holds none of its answers.

     So the answers travel in the account's metadata, and this is where
     they become rows. It runs on every sign-in and every page load,
     finds a shelf already there nearly every time, and does nothing.

     Deliberately tolerant: a member who cannot be provisioned still
     gets a working signed-in site, minus a shelf, which is recoverable.
     Throwing here would leave them staring at a dead page instead. */
  var justProvisioned = null;

  function provision(){
    if (!SB || !uid || !user) return Promise.resolve();
    var meta = user.user_metadata || {};
    /* No username in the metadata means an account made before this
       existed. Those already have shelves; there is nothing to make. */
    if (!meta.username) return Promise.resolve();

    return SB.from("shelves").select("user_id").eq("user_id", uid).limit(1)
      .then(function(res){
        if (res.error || (res.data && res.data.length)) return null;
        return SB.from("shelves").insert({
          user_id: uid,
          name: meta.name || meta.username,
          username: meta.username,
          items: []
        }).then(function(r2){
          /* user_id is the primary key, so two tabs racing produces one
             shelf and one harmless duplicate-key error, not two shelves. */
          if (r2.error) return null;
          var ok = !!meta.email_ok;
          SB.from("member_prefs").upsert({
            user_id: uid,
            email_ok: ok,
            email_ok_at: (ok ? new Date().toISOString() : null)
          }, { onConflict:"user_id" }).then(null, function(){});
          justProvisioned = { optedIn: ok };
          return null;
        }, function(){ return null; });
      }, function(){ return null; });
  }

  /* The Phase 4 step, for the confirmed arrival as much as for the
     member who never left. It waits for the refresh so that the page
     behind the welcome step is their own shelf and not an empty one. */
  function afterProvision(){
    if (!justProvisioned) return;
    var v = justProvisioned;
    justProvisioned = null;
    setTimeout(function(){ showWelcome(v.optedIn); }, 600);
  }

  function loadAdmin(){
    if (!uid) { amOwner = false; return Promise.resolve(); }
    return SB.from("club_admins").select("user_id").eq("user_id", uid).limit(1)
      .then(function(res){ amOwner = !res.error && !!(res.data && res.data.length); },
            function(){ amOwner = false; });
  }

  /* ---------- reading the wall ---------- */
  function mapRow(r){
    return { id: r.user_id,
             b: { name:   r.name || "",
                  user:   r.username || "",
                  items:  Array.isArray(r.items) ? r.items : [],
                  joined: r.joined ? Date.parse(r.joined) : Date.now(),
                  /* The reader card. Every one of these is optional and
                     starts as null, which is why they are read with
                     fallbacks rather than assumed to exist: eight
                     members had none of them the moment the columns
                     were added. */
                  bio:     r.bio || "",
                  genres:  Array.isArray(r.genres) ? r.genres : [],
                  authors: Array.isArray(r.fav_authors) ? r.fav_authors : [],
                  reading: r.reading_title
                           ? { t: r.reading_title, a: r.reading_author || "", c: r.reading_cover_id || null }
                           : null,
                  starter: r.starter_title
                           ? { t: r.starter_title, a: r.starter_author || "", c: r.starter_cover_id || null }
                           : null } };
  }

  /* What goes under a review. The username is the signature; the name
     on the account is the fallback for the people who joined before
     usernames existed, and they are asked for one on their profile.
     Never both -- a review signed "mila (Mila Tester)" tells the
     reader something they did not ask to know. */
  function signature(b){
    if (!b) return "Someone";
    return b.user ? "@" + b.user : (b.name || "Someone");
  }

  var loading = false;
  function refresh(){
    if (loading) return Promise.resolve();
    loading = true;
    /* rec_book is not selected: it was the book people named when they
       signed up, the form no longer asks, and nothing displays it. The
       column stays in the database -- dropping it would throw away what
       the early members answered -- but the page has no use for it. */
    return SB.from("shelves").select(
      "user_id,name,username,items,joined,bio,genres,fav_authors,"
      + "reading_title,reading_author,reading_cover_id,"
      + "starter_title,starter_author,starter_cover_id"
    ).then(function(res){
      loading = false;
      ready = true;
      if (res.error) { revNote.textContent = failMsg(res.error); paintShelf(); return; }
      rows = (res.data || []).map(mapRow);
      mine = null;
      rows.forEach(function(r){ if (r.id === uid) mine = r; });
      revNote.textContent = "";
      /* Draw immediately with whatever follow state is already known,
         then again once the fresh one lands. Waiting on a second round
         trip before showing anybody's shelf would be a poor trade. */
      paintShelf();
      render();
      paintRecs();
      paintPoll();
      if (VIEWING) paintUser();
      loadFollows().then(function(){ paintShelf(); render(); if (VIEWING) paintUser(); });
      loadLikes().then(function(){ render(); });
    }, function(err){
      loading = false; ready = true;
      revNote.textContent = failMsg(err);
      paintShelf();
    });
  }

  /* ---------- writing ---------- */
  db = {
    doc: function(path){
      var id = String(path).split("/").pop();
      return {
        set: function(body){
          if (!uid) return Promise.reject({ code:"signed_out" });
          var patch = {
            user_id: id,
            name:    String(body.name || "").slice(0,40),
            items:   (body.items || []).slice(0, MAX_PER_SHELF)
          };
          /* An upsert writes the whole row, so a column left out here
             would be set back to null. The username is not this
             function's business, but it is this function's problem. */
          if (body.username != null) patch.username = body.username;
          else if (mine && mine.b.user) patch.username = mine.b.user;

          /* And neither is the reader card, for the same reason and with
             worse consequences. This function saves a REVIEW. If the
             eight Phase 2 columns are left out of the patch, somebody
             posting a review would silently lose their bio, their
             genres and both of their books -- work they did on a
             different page, destroyed by an unrelated action.

             So they are carried through untouched, read back from the
             copy refresh() already holds. This is belt and braces: it
             is correct whether or not an upsert really does null the
             columns it omits, and the cost of being wrong in the other
             direction is somebody's profile. */
          if (mine && mine.b) {
            var card = mine.b;
            patch.bio              = card.bio || null;
            patch.genres           = (card.genres  && card.genres.length)  ? card.genres  : null;
            patch.fav_authors      = (card.authors && card.authors.length) ? card.authors : null;
            patch.reading_title    = card.reading ? card.reading.t : null;
            patch.reading_author   = card.reading ? (card.reading.a || null) : null;
            patch.reading_cover_id = card.reading ? (card.reading.c || null) : null;
            patch.starter_title    = card.starter ? card.starter.t : null;
            patch.starter_author   = card.starter ? (card.starter.a || null) : null;
            patch.starter_cover_id = card.starter ? (card.starter.c || null) : null;
          }
          return SB.from("shelves").upsert(patch, { onConflict:"user_id" }).then(function(res){
            if (res.error) return Promise.reject(res.error);
            return refresh();
          });
        }
      };
    }
  };

  /* ---------- one member's review appears on another's open page ---------- */
  try {
    SB.channel("shelves-live")
      .on("postgres_changes", { event:"*", schema:"public", table:"shelves" },
          function(){ refresh(); })
      .on("postgres_changes", { event:"*", schema:"public", table:"follows" },
          function(){ loadFollows().then(function(){ render(); paintProfile(); if (VIEWING) paintUser(); }); })
      .on("postgres_changes", { event:"*", schema:"public", table:"recommendations" },
          function(){ loadRecs(); })
      .on("postgres_changes", { event:"*", schema:"public", table:"votes" },
          function(){ loadVotes(); })
      .on("postgres_changes", { event:"*", schema:"public", table:"want_to_read" },
          function(){ loadWant(); })
      .on("postgres_changes", { event:"*", schema:"public", table:"club_reads" },
          function(){ loadClubReads(); })
      .on("postgres_changes", { event:"*", schema:"public", table:"review_likes" },
          function(){ loadLikes().then(function(){ render(); }); })
      .subscribe();
  } catch (e) {}

  /* ---------- signing in and out ---------- */
  var signForm=$("signform"), signMsg=$("signmsg"), signBtn=$("signbtn"),
      signEmail=$("semail"), signPass=$("spass"), signOutBtn=$("signout");

  if (signForm) signForm.addEventListener("submit", function(e){
    e.preventDefault();
    var em=(signEmail.value||"").trim(), pw=signPass.value||"";
    if (!EMAIL.test(em)) { signMsg.textContent="That email address doesn\u2019t look right."; signEmail.focus(); return; }
    if (!pw)             { signMsg.textContent="And your password.";                          signPass.focus();  return; }
    signBtn.disabled = true;
    signMsg.textContent = "Signing you in\u2026";
    SB.auth.signInWithPassword({ email:em, password:pw }).then(function(res){
      signBtn.disabled = false;
      if (res.error) { signMsg.textContent = authMsg(res.error); return; }
      signMsg.textContent = "";
      signForm.reset();
      location.hash = "#blurb";
    }, function(err){
      signBtn.disabled = false;
      signMsg.textContent = authMsg(err);
    });
  });

  /* One card, two forms. The heading changes with them so it is never
     ambiguous which one is on screen. */
  (function(){
    var joinF=$("joinform"), signF=$("signform"), title=$("authtitle"),
        toSign=$("tosignin"), toJoin=$("tojoin");
    if(!joinF || !signF || !toSign || !toJoin) return;
    function mode(signing){
      joinF.hidden = signing;
      signF.hidden = !signing;
      if (title) title.textContent = signing ? "Sign in" : "Create an account";

      /* The page heading has to move too. A banner reading "Join Blurb"
         over a sign-in form is the sort of small wrongness that makes
         people think they are in the wrong place and leave. */
      var head=$("joinhead"), lede=$("joinlede");
      if (head) head.textContent = signing ? "Welcome back" : "Join Blurb";
      if (lede) {
        if (signing) {
          lede.textContent = "Sign back in to Blurb.";
        } else {
          lede.innerHTML = "Joining Blurb is easy. Just enter your name, your email address and "
            + "<span class=\"mark\">you\u2019re good to go</span>. If you like, you can also recommend a book.";
        }
      }
      var first = signing ? $("semail") : $("jname");
      if (first) first.focus();
    }
    toSign.addEventListener("click", function(){ mode(true); });
    toJoin.addEventListener("click", function(){ mode(false); });

    /* #signin is the join page showing the other form: the router's ALIAS
       gets you to the page, this is what makes the hash mean "sign in".
       Both hashes are handled, not just the new one -- otherwise pressing
       join while the sign-in form is up would leave it up. */
    function fromHash(){
      var h = (location.hash || "").replace(/^#/, "");
      if (h === "signin") mode(true);
      else if (h === "join") mode(false);
    }
    window.addEventListener("hashchange", fromHash);
    fromHash();
  })();

  /* Signing out moved into the account menu on the nav, where it is
     reachable from every page rather than only from the shelf. */

  /* Signing out lives on the shelf, which is where the nav icon leads.
     There is no sign out in the nav itself: the icon is a face, not a
     menu, and a second sign-out button beside it would be a third way
     to do something nobody does twice. */

  if (signOutBtn) signOutBtn.addEventListener("click", function(){
    SB.auth.signOut().then(function(){
      editingName = false;
      location.hash = "#home";
    });
  });

  /* ==================================================================
     The monthly vote

     One member, one vote, changeable until the ballot closes. The
     primary key on (user_id, month) is what enforces that, so the
     percentages are a count of people and not of clicks.

     Every vote is readable by everyone, which is how the bars can be
     drawn at all. Who voted for what is therefore not private, and
     that is a deliberate call rather than an oversight: a tally only
     the counter can see is not a tally anybody has reason to trust.
     ================================================================== */
  var voteRows = [], voteBusy = false;

  function pollEl(){ return $("poll"); }
  function voteMonth(){ var el = pollEl(); return el ? (el.getAttribute("data-month") || "") : ""; }

  /* When the ballot shuts.

     data-closes is the last day voting is open, inclusive. It is read as
     the end of that day in the READER's own timezone, which is the only
     reading that matches what the sentence on screen says: somebody in
     Malta told "voting closes on the 31st" should be able to vote at
     eleven at night on the 31st.

     This is a date on an element, not a row in a table, because nothing
     else needs to know it and the ballot it belongs to is edited in the
     same place. No attribute means a vote that never closes, which is
     what every ballot did before this. */
  function closesAt(){
    var el = pollEl();
    if (!el) return null;
    var d = (el.getAttribute("data-closes") || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    var parts = d.split("-");
    var t = new Date(+parts[0], +parts[1] - 1, +parts[2], 23, 59, 59, 999);
    return isFinite(t.getTime()) ? t : null;
  }

  function pollClosed(){
    var t = closesAt();
    return !!t && Date.now() > t.getTime();
  }

  function closedWords(){
    var t = closesAt();
    if (!t) return "Voting is closed.";
    return "Voting closed on " + t.toLocaleDateString(undefined,
             { year:"numeric", month:"long", day:"numeric" }) + ".";
  }

  function loadVotes(){
    var month = voteMonth();
    if (!SB || !month) return Promise.resolve();
    return SB.from("votes").select("user_id,choice").eq("month", month)
      .then(function(res){
        voteRows = (res.error || !res.data) ? [] : res.data;
        paintPoll();
      }, function(){ voteRows = []; paintPoll(); });
  }

  function myVote(){
    if (!uid) return null;
    var found = null;
    voteRows.forEach(function(r){ if (r.user_id === uid) found = r.choice; });
    return found;
  }

  function paintPoll(){
    var el = pollEl(), msg = $("pollmsg");
    if (!el) return;

    var counts = {}, total = 0;
    voteRows.forEach(function(r){
      counts[r.choice] = (counts[r.choice] || 0) + 1;
      total++;
    });

    var chosen = myVote();

    /* Once the ballot shuts, the result is just a result: there is no
       vote left to influence, so it is shown to everybody, members and
       visitors alike. That was the other half of what the brief asked
       for and the half that had nowhere to hang, because nothing ever
       closed. */
    var closed = pollClosed();

    /* Results stay shut until you have voted.

       The reason is that a running tally changes the vote it is
       measuring: four people have picked Hotel du Lac is an argument,
       and it arrives before you have made up your own mind. Casting a
       vote is what opens them, so everybody answers the same question.

       Taking your vote back closes them again, which is the honest
       behaviour -- otherwise voting once would be a way of buying a
       permanent look at the standings.

       How many have voted is NOT a result and stays visible: it says
       how busy the ballot is without saying which way it is going. */
    var revealed = !!chosen || closed;

    [].forEach.call(el.querySelectorAll("button.opt"), function(b){
      var key = b.getAttribute("data-opt");
      var n = counts[key] || 0;
      /* Before anybody has voted the bars are all zero, and four empty
         bars say less than nothing -- they look like a result. So the
         percentages stay as the em dash they ship with until the first
         vote is in. */
      var pct = (revealed && total) ? Math.round((n / total) * 100) : null;

      /* A bar with any width at all is a result, so it stays at zero
         until the results are open. */
      var bar = b.querySelector(".bar");
      if (bar) bar.style.width = (pct === null ? 0 : pct) + "%";

      /* The share and the count together. A percentage on its own hides
         how thin it is -- 100% of one vote and 100% of forty read the
         same, and this club is small enough for that to matter. */
      var out = b.querySelector(".pct");
      if (out) out.textContent = pct === null
        ? "\u2014"
        : pct + "% \u00b7 " + n + (n === 1 ? " vote" : " votes");

      var mine = chosen === key;
      /* The stylesheet already draws the chosen option from
         aria-pressed, so the state is set once, where a screen reader
         reads it too. */
      b.setAttribute("aria-pressed", mine ? "true" : "false");

      /* Signed out, the buttons stay as they shipped: inert, and
         honest about it. A shut ballot disables them for everybody --
         including whoever already voted, who can no longer change
         their mind, which is the point of a closing date. */
      b.disabled = !uid || voteBusy || closed;
    });

    if (msg) {
      /* How many have voted is shown in every state -- that was the one
         thing the poll never said. Which way they voted is shown only
         to somebody who has voted. total is a number counted here, so
         there is nothing to escape. */
      var tally = total ? ("  " + total + (total === 1 ? " vote" : " votes") + " so far.") : "";

      if (!ready)       msg.textContent = "";
      /* A shut ballot says the same thing to everyone. Whether you voted
         changes the wording, not what you can see. */
      else if (closed)  msg.textContent = closedWords()
                                        + (total
                                           ? "  " + total + (total === 1 ? " vote" : " votes")
                                             + " in all." + (chosen ? "  Yours was one of them." : "")
                                           : "  Nobody voted.");
      else if (!uid)    msg.innerHTML = '<a href="#join">Join the club</a> or sign in to vote.'
                                      + (total ? '  ' + total + (total === 1 ? ' vote' : ' votes') + ' so far.' : '');
      else if (chosen)  msg.textContent = "Your vote is in. Press another to change it." + tally;
      else              msg.textContent = total
                                        ? "Results appear after you vote." + tally
                                        : "Nobody has voted yet. Go first.";
    }
  }

  function castVote(choice){
    var month = voteMonth();
    if (!SB || !uid || !month || voteBusy) return;
    /* The buttons are disabled once the ballot shuts, but a disabled
       button is a hint, not a lock -- it is one devtools click from
       being pressed. Checked here too.

       Worth saying plainly: this is the page refusing, not the
       database. public.votes has no idea the ballot has a closing
       date, so somebody writing to the API directly could still vote
       late. For a book club picking next month's read that is an
       acceptable place to stop; if it ever matters, the closing date
       belongs in a table with a policy over it rather than in an
       attribute. */
    if (pollClosed()) return;
    var msg = $("pollmsg");

    /* Pressing your own choice again takes the vote back, which is the
       only way out that does not need a second control. */
    var undo = myVote() === choice;

    voteBusy = true; paintPoll();

    var work = undo
      ? SB.from("votes").delete().eq("user_id", uid).eq("month", month)
      : SB.from("votes").upsert({ user_id:uid, month:month, choice:choice },
                                { onConflict:"user_id,month" });

    work.then(function(res){
      voteBusy = false;
      if (res && res.error) { if (msg) msg.textContent = failMsg(res.error); paintPoll(); return; }
      return loadVotes();
    }, function(err){
      voteBusy = false;
      if (msg) msg.textContent = failMsg(err);
      paintPoll();
    });
  }

  (function(){
    var el = pollEl();
    if (!el) return;
    el.addEventListener("click", function(e){
      var b = e.target.closest ? e.target.closest("button.opt") : null;
      if (!b || b.disabled) return;
      castVote(b.getAttribute("data-opt"));
    });
  })();

  /* ==================================================================
     Recommendations

     A member pushes a book; Our Recs counts the pushes. One member,
     one push, one book -- there is no weighting and no score, because
     the moment a number can be moved by one person it stops being a
     measure of the club.

     The house picks stay on the page until the club has pushed enough
     books to fill it. An empty "most recommended" grid says nothing;
     a grid of four books recommended once each says something worse,
     which is that nobody is here. Below the threshold the real recs
     are simply not shown yet, and the picks hold the page.
     ================================================================== */
  var RECS_NEEDED = 6;      /* distinct books before the club's list appears */
  var recRows = [], recBusy = false;

  function recKey(t, a){
    return String(t||"").trim().toLowerCase() + "\u0000" + String(a||"").trim().toLowerCase();
  }

  /* Set once, the first time the database tells us it has never heard
     of recommendations.why -- which happens if this page is deployed
     before 002_want_to_read_and_why.sql is run. The alternative to
     noticing is Our Recs going blank, because PostgREST fails the
     WHOLE select over one unknown column. */
  var haveWhy = true;

  function recColumns(){
    return "id,user_id,title,author,cover_id,created_at" + (haveWhy ? ",why" : "");
  }

  function loadRecs(){
    if(!SB) return Promise.resolve();
    function run(){
      return SB.from("recommendations")
        .select(recColumns())
        .order("created_at", { ascending:false });
    }
    function settle(res){
      /* 42703 is Postgres for "no such column". Anything else is a
         normal failure and is treated as one. */
      if (res && res.error && haveWhy &&
          (res.error.code === "42703" ||
           /why/.test(String(res.error.message || "")))) {
        haveWhy = false;
        return run().then(settle);
      }
      recRows = (res.error || !res.data) ? [] : res.data;
      paintRecs();
      /* They land after the profile has already drawn once. */
      if (VIEWING) paintUser(); else paintProfile();
    }
    return run().then(settle, function(){ recRows = []; paintRecs(); });
  }

  /* ---------- the want-to-read shelf ---------- */

  var wantRows = [], haveWant = true;

  function loadWant(){
    if (!SB || !haveWant) return Promise.resolve();
    return SB.from("want_to_read")
      .select("id,user_id,title,author,cover_id,created_at")
      .order("created_at", { ascending:false })
      .then(function(res){
        if (res.error) {
          /* 42P01 is "no such table" -- the migration has not been run.
             An empty shelf is the honest thing to show, and the button
             that would add to it is hidden rather than offered and
             broken. */
          if (res.error.code === "42P01" || /want_to_read/.test(String(res.error.message || ""))) {
            haveWant = false;
          }
          wantRows = [];
        } else {
          wantRows = res.data || [];
        }
        paintShelfTabs();
        if (VIEWING) paintUser(); else paintProfile();
      }, function(){ wantRows = []; paintShelfTabs(); });
  }

  function wantKey(t, a){
    return String(t || "").trim().toLowerCase() + "\u0000" + String(a || "").trim().toLowerCase();
  }

  function wantRowFor(t, a){
    var k = wantKey(t, a), found = null;
    wantRows.forEach(function(r){
      if (r.user_id === uid && wantKey(r.title, r.author) === k) found = r;
    });
    return found;
  }

  function wantOf(id){
    return wantRows.filter(function(r){ return r.user_id === id; });
  }

  /* Group by book, count the members, most-pushed first. Done here
     rather than in SQL because the whole table is already on the page
     and a second round trip would buy nothing. */
  function recTally(){
    var byBook = {}, order = [];
    recRows.forEach(function(r){
      var k = recKey(r.title, r.author);
      if(!byBook[k]){
        byBook[k] = { title:r.title, author:r.author||"", cover:r.cover_id||"", who:{}, n:0 };
        order.push(k);
      }
      var b = byBook[k];
      if(b.who[r.user_id]) return;       /* belt and braces; the index already stops this */
      b.who[r.user_id] = true; b.n++;
      if(!b.cover && r.cover_id) b.cover = r.cover_id;
    });
    return order.map(function(k){ return byBook[k]; })
                .sort(function(a,b){ return b.n - a.n || a.title.localeCompare(b.title); });
  }

  /* Whether you can write at all is the composer's business now -- it
     only appears to a signed-in member with a shelf -- so this is left
     with one job: the club's list on Our Recs. The list of what you
     have pushed lives on your profile, where your reviews are. */
  function paintRecs(){
    var club=$("recclub"), grid=$("recclubgrid"), note=$("recclubnote"),
        house=$("housepicks"), houseNote=$("housenote");
    if(!grid) return;

    /* ---------- the club's list, once there is one ---------- */
    var tally = recTally();
    var enough = tally.length >= RECS_NEEDED;

    if(club) club.hidden = !enough;
    if(house) house.hidden = enough;
    if(houseNote) houseNote.hidden = enough;

    if(enough && grid){
      grid.textContent = "";
      if(note) note.textContent = tally.length + " books, recommended by the people who read them";
      tally.slice(0, 12).forEach(function(b){
        var card = document.createElement("article");
        card.className = "card minw stack";
        card.style.gap = "11px";

        var pill = document.createElement("span");
        pill.className = "reccount";
        var num = document.createElement("b");
        num.textContent = b.n;
        pill.appendChild(num);
        pill.appendChild(document.createTextNode(b.n === 1 ? "recommendation" : "recommendations"));
        card.appendChild(pill);

        var h = document.createElement("h3");
        h.className = "h3";
        h.textContent = b.title + (b.author ? " \u2014 " + b.author : "");
        /* bookRow draws the jacket, or the tinted card when there is none */
        card.appendChild(bookRow({ t:b.title, a:b.author, c:b.cover }, [h]));

        var add = addRecBtn(b.title, b.author, b.cover);
        var want = wantBtn(b.title, b.author, b.cover);
        if (add || want) {
          var row = document.createElement("div");
          row.className = "row";
          if (add)  row.appendChild(add);
          if (want) row.appendChild(want);
          card.appendChild(row);
        }
        grid.appendChild(card);
      });
    }
  }

  /* One list, both profiles, and on your own it can be undone from
     here. Both this and the list on Our Recs call the same
     unrecommend(), so there are two doors onto one room rather than
     two implementations to drift apart. */
  /* Three, and a way to see the rest. A profile is a glance, and a
     reader with forty recommendations should not push everything else
     off the screen -- but the rest are one press away, never gone. */
  var RECS_SHOWN = 3;
  var recOpen = {};          /* list id -> showing all of them */

  function paintRecsOf(who, ulId, countId, emptyId, wrapId){
    var ul = $(ulId);
    if (!ul) return;
    var count = countId && $(countId), empty = emptyId && $(emptyId), wrap = wrapId && $(wrapId);

    var mineRows = recRows.filter(function(r){ return r.user_id === who; });
    /* The query already asks for newest first; this keeps it true even
       if the rows ever arrive from somewhere that does not. */
    mineRows.sort(function(a, b){
      return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
    });

    if (wrap) wrap.hidden = !mineRows.length;
    if (empty) empty.hidden = mineRows.length > 0;
    if (count) count.textContent = mineRows.length
      ? mineRows.length + (mineRows.length === 1 ? " book" : " books") : "";

    var open = !!recOpen[ulId];
    var shown = open ? mineRows : mineRows.slice(0, RECS_SHOWN);

    ul.textContent = "";
    shown.forEach(function(r){
      var li = document.createElement("li");

      var t = document.createElement("span");
      t.className = "t";
      t.textContent = r.title + (r.author ? " \u2014 " + r.author : "");
      li.appendChild(t);

      /* The reason, where there is one. textContent, not innerHTML:
         this is the one field on the site where a member writes a
         sentence that is then shown to everybody else. */
      if (r.why) {
        var w = document.createElement("span");
        w.className = "recwhy";
        w.textContent = r.why;
        li.appendChild(w);
      }

      if (uid && r.user_id === uid) {
        /* Your own: the way to undo it, where the thing itself is. */
        var x = document.createElement("button");
        x.type = "button";
        x.className = "xbtn";
        x.textContent = "Remove";
        x.addEventListener("click", function(){ x.disabled = true; unrecommend(r.id); });
        li.appendChild(x);
      } else {
        /* Somebody else's: the way to make it yours too, and the
           quieter way to just note it down for later. wantBtn returns
           null for a book you have already read, so this is only ever
           offered for one that is genuinely new to you. */
        var add = addRecBtn(r.title, r.author, r.cover_id);
        if (add) li.appendChild(add);
        var wb = wantBtn(r.title, r.author, r.cover_id);
        if (wb) li.appendChild(wb);
      }
      ul.appendChild(li);
    });

    /* The toggle is built here rather than sitting in the markup,
       because it must not exist at all when there is nothing behind
       it: a "show all 3" under three books is a button that lies. */
    var moreId = ulId + "-more";
    var old = $(moreId);
    if (old && old.parentNode) old.parentNode.removeChild(old);

    if (mineRows.length > RECS_SHOWN) {
      var row = document.createElement("div");
      row.id = moreId;
      row.className = "row";
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn ghost";
      b.style.cssText = "padding:7px 16px;font-size:.78rem";
      b.textContent = open ? "Show fewer"
                           : "Show all " + mineRows.length;
      b.addEventListener("click", function(){
        recOpen[ulId] = !open;
        paintRecsOf(who, ulId, countId, emptyId, wrapId);
      });
      row.appendChild(b);
      if (ul.parentNode) ul.parentNode.insertBefore(row, ul.nextSibling);
    }
  }

  /* Usernames are stored lower case -- the database insists on it -- so
     they are capitalised here, for display only. The stored handle is
     untouched: @alison stays @alison wherever it is a handle, and becomes
     Alison only where it is being read as a name. */
  function titleCase(w){
    return w ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  }

  function recsHeading(b, mine){
    var who = b && b.user ? titleCase(b.user) : (b && b.name ? b.name : "");
    if (!who) return mine ? "Your Recs" : "Their Recs";
    /* No cleverness about names ending in s. Picking between Thomas's
       and Thomas' is an argument, and the apostrophe-s form is the one
       that never looks like a typo. */
    return who + "\u2019s Recs";
  }

  /* Somebody else already typed this book's name and had it matched,
     so asking for it again would be asking for a worse copy. The row is
     built from theirs, which also means both rows share a key and the
     count goes up by one instead of splitting in two. */
  function addToMyRecs(title, author, cover, btn){
    if (!SB || !uid || recBusy) return;
    recBusy = true;
    if (btn) { btn.disabled = true; btn.textContent = "adding\u2026"; }
    SB.from("recommendations")
      .insert({ user_id:uid, title:title, author:author || null, cover_id:cover || null })
      .then(function(res){
        recBusy = false;
        if (res && res.error) {
          if (btn) { btn.disabled = false; btn.textContent = "add to your recs"; }
          var m = $("recmsg"); if (m) m.textContent = failMsg(res.error);
          return;
        }
        return loadRecs();
      }, function(){
        recBusy = false;
        if (btn) { btn.disabled = false; btn.textContent = "add to your recs"; }
      });
  }

  /* Null when it would do nothing: signed out, or already yours. */
  function addRecBtn(title, author, cover){
    if (!uid) return null;
    var already = recRows.some(function(r){
      return r.user_id === uid && recKey(r.title, r.author) === recKey(title, author);
    });
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn ghost";
    b.classList.add("small");
    if (already) {
      b.disabled = true;
      b.textContent = "on your shelf";
      return b;
    }
    b.className = "btn hi";
    b.textContent = "add to your recs";
    b.addEventListener("click", function(){ addToMyRecs(title, author, cover, b); });
    return b;
  }

  /* ---------- putting a book on the want-to-read shelf ---------- */

  var wantBusy = false;

  function toggleWant(title, author, cover, btn){
    if (!SB || !uid || wantBusy || !haveWant) return;
    var existing = wantRowFor(title, author);
    wantBusy = true;
    if (btn) { btn.disabled = true; btn.textContent = existing ? "removing…" : "adding…"; }

    var q = existing
      ? SB.from("want_to_read").delete().eq("id", existing.id)
      : SB.from("want_to_read").insert({
          user_id: uid, title: title, author: author || null, cover_id: cover || null
        });

    q.then(function(res){
      wantBusy = false;
      if (res && res.error) {
        if (btn) { btn.disabled = false; btn.textContent = existing ? "on your list" : "+ want to read"; }
        revNote.textContent = failMsg(res.error);
        return;
      }
      return loadWant();
    }, function(err){
      wantBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = existing ? "on your list" : "+ want to read"; }
      revNote.textContent = failMsg(err);
    });
  }

  /* Null when it would do nothing: signed out, no shelf to put it on
     yet, no title to put there -- or a book you have already read.

     That last one is the point of this rule. "Want to read" is a plan,
     and you cannot plan to read something you have already reviewed or
     recommended: recommending a book says you have read it, and
     reviewing one says so louder. Offering the button there is
     offering to add your own recommendation to your own to-do list.

     One test rather than four, because the same thing was wrong in
     four places: your own rec on Our Recs, your own rec on a profile,
     your own review in the dialog, and the club book once you have
     written about it.

     Unlike "add to your recs" this button does NOT disable itself once
     the book is on the want-to-read shelf -- it becomes the way back
     off. Wanting to read something is a thing people change their mind
     about, and a dead "on your list" button would make that a dead
     end. */
  function wantBtn(title, author, cover, quiet){
    if (!uid || !haveWant || !title) return null;
    /* Already yours, reviewed or recommended. booksOf() is the same
       map the taste match uses, so the two agree on what counts as
       "a book you have put your name to". */
    if (booksOf(uid)[sameBook(title, author)]) return null;
    var on = !!wantRowFor(title, author);
    var b = document.createElement("button");
    b.type = "button";
    /* quiet: an underlined word rather than a blob. The cover grid gives
       each card about 104px, and a blob button that cannot wrap is wider
       than that -- it would hang out of the card. The cards already use
       this understated style for "remove", so the two match. */
    if (quiet) {
      b.className = "shelfoff";
      b.textContent = on ? "on your list" : "+ want to read";
    } else {
      b.className = on ? "btn ghost on small" : "btn ghost small";
      b.textContent = on ? "on your list" : "+ want to read";
    }
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.title = on ? "Take it off your want-to-read shelf" : "Put it on your want-to-read shelf";
    b.addEventListener("click", function(){ toggleWant(title, author, cover, b); });
    return b;
  }

  function unrecommend(id){
    if(!SB || recBusy) return;
    recBusy = true;
    SB.from("recommendations").delete().eq("id", id).then(function(res){
      recBusy = false;
      var msg = $("recmsg");
      if(res.error){ if(msg) msg.textContent = failMsg(res.error); return; }
      if(msg) msg.textContent = "";
      loadRecs();
    }, function(err){
      recBusy = false;
      var msg = $("recmsg"); if(msg) msg.textContent = failMsg(err);
    });
  }

  /* ---------- naming the book ----------
     Open Library has no fuzzy matching: one wrong letter in the title
     OR the author and the search returns nothing at all. That is the
     whole duplicate problem, because what gets stored is what gets
     counted, and "Piranessi" counts as its own book forever.

     So the lookup tries title and author together, then the title on
     its own -- a mistyped author is the commoner slip, and a title
     alone usually resolves and brings the right author back with it.
     What it finds is offered, never applied: a title-only search for
     "Chess" returns Bobby Fischer, not Zweig, so a page that quietly
     corrected it would be confidently wrong. */
  /* The counter only speaks up near the limit. A number that sits there
     from the first keystroke reads as a target to fill. */
  if ($("rwhy")) $("rwhy").addEventListener("input", function(){
    var left = 200 - $("rwhy").value.length, out = $("rwhycount");
    if (!out) return;
    out.textContent = left <= 40
      ? left + (left === 1 ? " character left" : " characters left")
      : "";
  });
  /* ---------- review, or just a recommendation ----------
     One box under your shelf, two things it can be. Switching is a
     display change and nothing else: whatever is half-typed in the
     other form is still there when you come back, because nothing is
     cleared and nothing is submitted by moving between them. */
  function showComposerTab(which){
    var rev = $("revform"), rec = $("recform"),
        tr = $("tabreview"), tc = $("tabrec"), note = $("whatnownote");
    if (!rev || !rec) return;
    var reviewing = which !== "rec";

    rev.hidden = !reviewing;
    rec.hidden = reviewing;
    if (tr) { tr.className = reviewing ? "btn" : "btn ghost";
              tr.setAttribute("aria-pressed", reviewing ? "true" : "false"); }
    if (tc) { tc.className = reviewing ? "btn ghost" : "btn";
              tc.setAttribute("aria-pressed", reviewing ? "false" : "true"); }
    if (note) note.textContent = reviewing
      ? "A book you have read and want to say something about."
      : "A book you want to recommend, without writing anything.";
  }

  /* The + on your own shelf. The composer lives on Beyond the Blurb and
       the shelf grid on your profile, so this navigates rather than
       scrolls -- and it reuses the existing tab buttons rather than
       calling showComposerTab directly, so whatever those buttons do
       today, the + does the same.

       "Want to read" has no composer: a book joins that shelf from a
       book card, so the + sends you where the cards are. */
    if ($("ptab-add")) $("ptab-add").addEventListener("click", function(){
      var which = this.dataset.tab || "reviewed";
      if (which === "want") { location.hash = "#recs"; return; }
      location.hash = "#blurb";
      /* After the hash change, so the page is on screen before the form
         under it is swapped, focused and scrolled to. */
      setTimeout(function(){
        var b = $(which === "recommended" ? "tabrec" : "tabreview");
        if (b) { b.click(); b.focus(); }
        var box = $("whatnow");
        if (box && box.scrollIntoView) box.scrollIntoView({ behavior:"smooth", block:"center" });
      }, 0);
    });

    if ($("tabreview")) $("tabreview").addEventListener("click", function(){ showComposerTab("review"); });
  if ($("tabrec"))    $("tabrec").addEventListener("click", function(){ showComposerTab("rec"); });

  var recForm = $("recform");
  if(recForm) recForm.addEventListener("submit", function(e){
    e.preventDefault();
    var msg = $("recmsg"), btn = $("recbtn");
    /* Settle first, then read: Enter submits without blurring, and the
       words saved have to be the words on screen. */
    pickRec.settle();
    var t = ($("rtitle").value || "").trim(), a = ($("rauthor").value || "").trim();
    if(!uid){ msg.textContent = "Sign in first."; return; }
    if(!t){ msg.textContent = "Which book?"; $("rtitle").focus(); return; }
    if(!a){ msg.textContent = "And who wrote it? The author is what keeps two people recommending the same book from becoming two books."; $("rauthor").focus(); return; }
    if(recBusy) return;

    /* No substitution any more. The picker has already put the match
       into the fields, so these two ARE the match -- or they are what
       somebody typed and kept on purpose. Either way the form says what
       the database is about to be told, which is the thing the old
       swap-at-submit could not promise.

       Two people who take the same match still store the same words,
       which was the point of that swap. */
    var useT = t, useA = a;
    var cover = pickRec.cover() ? String(pickRec.cover()) : null;

    /* Nothing found and not yet confirmed: say so and let the next press
       mean "yes, really". Obscure books exist; so do typos, and this
       costs one press to tell them apart. */
    if (!pickRec.found() && !pickRec.refused()) {
      msg.textContent = "No book found by that name. Check the spelling, or press Recommend it again to add it as you typed it.";
      /* Marks it refused, so the next press goes through. */
      if ($("recmine")) $("recmine").click();
      return;
    }

    var already = recRows.some(function(r){
      return r.user_id === uid && recKey(r.title, r.author) === recKey(useT, useA);
    });
    if(already){ msg.textContent = "You have already recommended that one."; return; }

    recBusy = true; btn.disabled = true; msg.textContent = "Adding it\u2026";
    /* Trimmed and collapsed before it is measured, so a line that is
       200 characters of which 20 are stray spaces is not refused for
       being too long. Null rather than "" when empty: an absent reason
       and an empty one are the same thing, and the database should
       hold one of them, not two. */
    var why = ($("rwhy") ? $("rwhy").value : "").replace(/\s+/g, " ").trim().slice(0, 200);
    var recPatch = { user_id:uid, title:useT.slice(0,120), author:useA.slice(0,80), cover_id:cover };
    /* Only sent if the column is known to exist, so that recommending
       still works on a deploy that landed before the migration. */
    if (haveWhy && why) recPatch.why = why;
    SB.from("recommendations")
      .insert(recPatch)
      .then(function(res){
        if(res && res.error) return Promise.reject(res.error);
        msg.textContent = (useT.toLowerCase() !== t.toLowerCase() || useA.toLowerCase() !== a.toLowerCase())
          ? "Added as " + useT + " \u2014 " + useA + "."
          : "Added. Thank you.";
        recForm.reset();
        pickRec.clear();
        $("recpick").hidden = true;
        setTimeout(function(){ if(msg.textContent.indexOf("Added") === 0) msg.textContent = ""; }, 5000);
        return loadRecs();
      }, function(err){ return Promise.reject(err); })
      .then(null, function(err){ msg.textContent = failMsg(err); })
      .then(function(){ recBusy = false; btn.disabled = false; });
  });

  /* ---------- start ---------- */
  SB.auth.getSession().then(function(res){
    adopt(res && res.data ? res.data.session : null);
    return loadAdmin();
  }).then(provision, provision)
    .then(refresh, refresh).then(loadRecs, loadRecs)
    .then(loadVotes, loadVotes).then(loadWant, loadWant)
    .then(loadVoteHistory, loadVoteHistory).then(loadClubReads, loadClubReads)
    .then(afterProvision, afterProvision);

  SB.auth.onAuthStateChange(function(evt, session){
    adopt(session);
    loadAdmin().then(provision, provision)
      .then(refresh, refresh).then(loadRecs, loadRecs)
      .then(loadVotes, loadVotes).then(loadWant, loadWant)
      .then(loadVoteHistory, loadVoteHistory).then(loadClubReads, loadClubReads)
      .then(afterProvision, afterProvision);
  });

  /* The tabs are wired once, against markup that is in the page from
     the start -- it does not wait for a session, so neither does this. */
  wireShelfTabs();

  /* ---------- the account menu and the dialogs ---------- */
  wireBox("editbox", "editclose");
  wireBox("peoplebox", "peopleclose");

  if ($("navmebtn")) $("navmebtn").addEventListener("click", function(e){
    e.preventDefault(); e.stopPropagation(); toggleNavMenu();
  });
  if ($("navpopshelf")) $("navpopshelf").addEventListener("click", closeNavMenu);
  if ($("navpopedit"))  $("navpopedit").addEventListener("click", openEdit);
  if ($("navpopout"))   $("navpopout").addEventListener("click", function(){
    closeNavMenu();
    SB.auth.signOut().then(function(){ editingName = false; location.hash = "#home"; });
  });
  if ($("pedit")) $("pedit").addEventListener("click", openEdit);

  /* A menu that only shuts by pressing the button again is a menu people
     leave open. Anywhere else, and Escape, closes it. */
  document.addEventListener("click", function(e){
    var pop = $("navmenu");
    if (!pop || pop.hidden) return;
    if (e.target.closest && e.target.closest("#navme")) return;
    closeNavMenu();
  });
  document.addEventListener("keydown", function(e){
    if (e.key === "Escape") closeNavMenu();
  });
})();
