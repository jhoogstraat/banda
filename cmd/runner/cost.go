package main

import (
	"os"
	"path/filepath"
	"strconv"
)

// costs tells what each turn cost. claude reports what its session cost so far,
// goes on from there when it resumes, and forgets what it spent since its last
// clean exit if it is killed; /clear starts another session at zero, until a
// restart resumes the first (TestContractCost). So the total to go on from is
// the one at the last clean exit, kept in file.
type costs struct {
	file   string             // per login: a thread that changes its login finds the session it left there
	first  string             // the session claude was started with, the one a restart resumes
	totals map[string]float64 // by session
}

func newCosts(sid string, resume bool) *costs {
	c := &costs{file: filepath.Join(os.Getenv("HOME"), ".banda", "cost-"+sessionID(configDir()+sid)), first: sid, totals: map[string]float64{}}
	if !resume {
		c.totals[sid] = 0
		c.save()
	} else if b, err := os.ReadFile(c.file); err == nil {
		c.totals[sid], _ = strconv.ParseFloat(string(b), 64)
	} // else a session of Banda 1.1.0 or of a deleted environment: its next turn's cost is unknown
	return c
}

// turn is what the turn cost that ended with session's total, 0 if unknown.
func (c *costs) turn(session string, total float64) float64 {
	before, ok := c.totals[session]
	if !ok && session == c.first {
		before = total
	}
	c.totals[session] = total
	return total - before
}

// save keeps the total claude goes on from: call it once claude exited by itself.
func (c *costs) save() {
	if total, ok := c.totals[c.first]; ok {
		os.MkdirAll(filepath.Dir(c.file), 0o700)
		os.WriteFile(c.file, strconv.AppendFloat(nil, total, 'g', -1, 64), 0o600)
	}
}
