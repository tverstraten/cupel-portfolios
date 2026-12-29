"""Canadian dollars converted to US dollars, how much being part of what a fit finds.

An account that may hold both currencies (accounts.ACCOUNT_TYPES) can move between them with nothing to pay but the
conversion's own cost, when it is registered: no tax is due on the exchange. So the fit is not held to the split the
accounts have today. `Convert.open()` gives settings whose registered pools have no fixed share (settings.Flex);
`fixed(x)` the ordinary ones once `x` is converted, which the final fit is made under and every figure comes from.

The margin account is left as it is: its buying power is stated for the Canadian dollars in it. So is a registered
account that backs the borrowing, while there is some.

In the book: an account's `may_convert` (absent: yes, for these types) and `convert`, what is to be converted of its
Canadian dollars; the book's `convert_fee`, the share of it the conversion costs.
"""
import dataclasses

from .settings import Flex

# the types that may, in the order they are drawn on: a US dividend has no US tax withheld in a retirement account,
# and has in a TFSA
ORDER = ("RRSP", "LIF", "TFSA")
CAD, USD = ("CAD", False), ("USD", False)
SMALL = 0.005               # less than this share of the capital is not worth converting, or leaving behind
ROUND = 100.0               # what is converted is a multiple of this


def may(book, a):
    """Whether an account's Canadian dollars may be converted."""
    backs = a["name"] in (book.get("collateral") or []) and book.get("margin", "off") != "off" and float(book.get("buying_power") or 0) > 0
    return book.get("country", "CA") == "CA" and a["type"] in ORDER and not backs and a.get("may_convert") is not False


def cleared(book):
    return dict(book, accounts=[dict(a, convert=0) for a in book.get("accounts", [])])


class Convert:
    def __init__(self, book, settings):
        """`settings`: a book -> (Settings, the rest), as api.settings_of."""
        self.book, self.settings = cleared(book), settings
        self.room = {a["name"]: float(a["balance"]) - float(a.get("usd") or 0) for a in self.book["accounts"] if may(book, a)}
        self.most = sum(self.room.values())
        self.fee = float(book.get("convert_fee") or 0)
        self.base, self.extra = settings(self.book)

    def spread(self, x):
        """{account: how much of `x` it converts}: one account after another, so as few as can be have anything to do."""
        out, kinds = {}, {a["name"]: a["type"] for a in self.book["accounts"]}
        for name in sorted(self.room, key=lambda n: (ORDER.index(kinds[n]), -self.room[n])):
            take = min(x, self.room[name])
            if take > 0:
                out[name] = round(take, 2)
                x -= take
        return out

    def fixed(self, x):
        part = self.spread(x)
        return self.settings(dict(self.book, accounts=[dict(a, convert=part.get(a["name"], 0)) for a in self.book["accounts"]]))

    def open(self):
        """(Settings, the rest) with the split left to the fit; the ordinary ones when nothing may be converted."""
        if self.most <= ROUND:
            return self.base, self.extra
        s, cap = self.base, self.base.book_cad
        share = dict(s.pool_share)
        share.setdefault(USD, 0.0)
        flex = Flex(CAD, USD, share[CAD], share[USD], self.most / cap, self.fee)
        pools = dict(self.extra["pools"])
        pools.setdefault(USD, {"cad": 0.0, "may_short": False, "accounts": {}})
        return dataclasses.replace(s, pool_keys=sorted(share), pool_share=share, flex=flex), dict(self.extra, pools=pools)

    def at(self, s, part):
        """The open settings with `part` (0 to 1) of what may be converted taken as converted: where a start begins."""
        x = part * s.flex.most
        share = dict(s.pool_share)
        share[CAD], share[USD] = s.flex.cad_share - x, s.flex.usd_share + x * (1 - s.flex.fee)
        return dataclasses.replace(s, pool_share=share)

    def chosen(self, s, pools, w):
        """What a fit under the open settings converts, in dollars: to the nearest ROUND, a sliver being none or all."""
        cap = self.base.book_cad
        got = sum(x for j, x in zip(pools, w) if s.pool_keys[j] == USD)
        x = (got - s.flex.usd_share) / (1 - s.flex.fee) * cap
        if x < SMALL * cap:
            return 0.0
        if x > self.most - SMALL * cap:
            return self.most
        return min(self.most, round(x / ROUND) * ROUND)


def settle(s, pools, w, s2):
    """A mix found under the open settings `s`, as a start under the fixed ones `s2`: (which columns are left, the pool
    of each, their weights), each registered pool holding exactly its money."""
    at = {k: j for j, k in enumerate(s2.pool_keys)}
    keep = [i for i, j in enumerate(pools) if s.pool_keys[j] in at]
    pools2 = [at[s.pool_keys[pools[i]]] for i in keep]
    scale = s.book_cad / s2.book_cad
    w2 = [float(w[i]) * scale for i in keep]
    for k in (CAD, USD):
        if k in at:
            mine = [n for n, j in enumerate(pools2) if j == at[k]]
            total = sum(w2[n] for n in mine)
            for n in mine:
                w2[n] = w2[n] * s2.pool_share[k] / total if total > 0 else s2.pool_share[k] / len(mine)
    return keep, pools2, w2
