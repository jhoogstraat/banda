package main

import (
	"os"
	"path/filepath"
	"strconv"
)

// costs tells what each turn of a session cost. claude reports what the session
// cost so far, goes on from there when it resumes, and forgets what it spent
// since its last clean exit if it is killed (TestContractCost). So the total to
// go on from is the one at the last clean exit, kept in file.
type costs struct {
	session string
	file    string // per login: a thread that changes its login finds the session it left there
	total   float64
	known   bool
}

func newCosts(session string, resume bool) *costs {
	c := &costs{session: session, file: filepath.Join(os.Getenv("HOME"), ".banda", "cost-"+sessionID(configDir()+session)), known: !resume}
	if !resume {
		c.save()
	} else if b, err := os.ReadFile(c.file); err == nil {
		c.total, err = strconv.ParseFloat(string(b), 64)
		c.known = err == nil
	} // else a session of Banda 1.1.0 or of a deleted environment: its next turn's cost is unknown
	return c
}

// turn is what the turn cost that ended with this total, 0 if unknown.
func (c *costs) turn(total float64) float64 {
	cost := total - c.total
	if !c.known {
		cost = 0
	}
	c.total, c.known = total, true
	return cost
}

// save keeps the total claude goes on from: call it once claude exited by itself.
func (c *costs) save() {
	if c.known {
		os.MkdirAll(filepath.Dir(c.file), 0o700)
		os.WriteFile(c.file, strconv.AppendFloat(nil, c.total, 'g', -1, 64), 0o600)
	}
}
