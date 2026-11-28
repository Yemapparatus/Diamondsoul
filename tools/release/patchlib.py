"""Exact-string patch helpers that keep a file's line endings (newline='': no CRLF translation on Windows)."""


class Patch:
    def __init__(self, path):
        self.path = path
        self.s = open(path, encoding="utf-8", newline="").read()

    def rep(self, a, b, count=1):
        n = self.s.count(a)
        assert n == count, (self.path, n, a[:120])
        self.s = self.s.replace(a, b)
        return self

    def block(self, start, end, new):
        """Replace from `start` up to (not including) `end`."""
        assert self.s.count(start) == 1, (self.path, start[:120])
        i = self.s.index(start)
        j = self.s.index(end, i)
        self.s = self.s[:i] + new + self.s[j:]
        return self

    def save(self):
        assert "\r\n" not in self.s, self.path
        open(self.path, "w", encoding="utf-8", newline="").write(self.s)
        print("saved", self.path)
