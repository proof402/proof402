// Code generated - DO NOT EDIT.
// This file is a generated binding and any manual changes will be lost.

package bindings

import (
	"context"
	"errors"
	"math/big"
	"strings"
	"time"

	ethereum "github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/accounts/abi/bind"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/event"
)

// Reference imports to suppress errors if they are not otherwise used.
var (
	_ = errors.New
	_ = big.NewInt
	_ = strings.NewReader
	_ = ethereum.NotFound
	_ = bind.Bind
	_ = common.Big1
	_ = types.BloomLookup
	_ = event.NewSubscription
	_ = abi.ConvertType
	_ = time.Tick
	_ = context.Background
)

// Proof402TypesPolicy is an auto generated low-level Go binding around an user-defined struct.
type Proof402TypesPolicy struct {
	Version     uint16
	ChainId     uint64
	Buyer       common.Address
	Seller      common.Address
	Verifier    common.Address
	Target      common.Address
	InvariantId [32]byte
	MaxAmount   *big.Int
	Deadline    uint64
	Salt        *big.Int
}

// VaultExploitVerifierMetaData contains all meta data concerning the VaultExploitVerifier contract.
var VaultExploitVerifierMetaData = &bind.MetaData{
	ABI: "[{\"type\":\"constructor\",\"inputs\":[{\"name\":\"factory_\",\"type\":\"address\",\"internalType\":\"contractChallengeVaultFactory\"},{\"name\":\"coin_\",\"type\":\"address\",\"internalType\":\"contractChallengeCoin\"},{\"name\":\"sandboxFunding_\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"floorBps_\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"invariantId_\",\"type\":\"bytes32\",\"internalType\":\"bytes32\"}],\"stateMutability\":\"nonpayable\"},{\"type\":\"function\",\"name\":\"EXEC_GAS\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"MAX_CALLS\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"SANDBOX_OVERHEAD_GAS\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"VERIFIER_VERSION\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"string\",\"internalType\":\"string\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"coin\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"address\",\"internalType\":\"contractChallengeCoin\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"factory\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"address\",\"internalType\":\"contractChallengeVaultFactory\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"floor\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"floorBps\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"invariantId\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"bytes32\",\"internalType\":\"bytes32\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"sandboxFunding\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"uint256\",\"internalType\":\"uint256\"}],\"stateMutability\":\"view\"},{\"type\":\"function\",\"name\":\"verifierVersion\",\"inputs\":[],\"outputs\":[{\"name\":\"\",\"type\":\"string\",\"internalType\":\"string\"}],\"stateMutability\":\"pure\"},{\"type\":\"function\",\"name\":\"verify\",\"inputs\":[{\"name\":\"policy\",\"type\":\"tuple\",\"internalType\":\"structProof402Types.Policy\",\"components\":[{\"name\":\"version\",\"type\":\"uint16\",\"internalType\":\"uint16\"},{\"name\":\"chainId\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"buyer\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"seller\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"verifier\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"target\",\"type\":\"address\",\"internalType\":\"address\"},{\"name\":\"invariantId\",\"type\":\"bytes32\",\"internalType\":\"bytes32\"},{\"name\":\"maxAmount\",\"type\":\"uint256\",\"internalType\":\"uint256\"},{\"name\":\"deadline\",\"type\":\"uint64\",\"internalType\":\"uint64\"},{\"name\":\"salt\",\"type\":\"uint256\",\"internalType\":\"uint256\"}]},{\"name\":\"evidence\",\"type\":\"bytes\",\"internalType\":\"bytes\"}],\"outputs\":[{\"name\":\"passed\",\"type\":\"bool\",\"internalType\":\"bool\"}],\"stateMutability\":\"nonpayable\"},{\"type\":\"event\",\"name\":\"SandboxAttempt\",\"inputs\":[{\"name\":\"adjudicator\",\"type\":\"address\",\"indexed\":true,\"internalType\":\"address\"},{\"name\":\"sandbox\",\"type\":\"address\",\"indexed\":true,\"internalType\":\"address\"},{\"name\":\"preBalance\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"},{\"name\":\"postBalance\",\"type\":\"uint256\",\"indexed\":false,\"internalType\":\"uint256\"},{\"name\":\"passed\",\"type\":\"bool\",\"indexed\":false,\"internalType\":\"bool\"}],\"anonymous\":false}]",
}

// VaultExploitVerifierABI is the input ABI used to generate the binding from.
// Deprecated: Use VaultExploitVerifierMetaData.ABI instead.
var VaultExploitVerifierABI = VaultExploitVerifierMetaData.ABI

// VaultExploitVerifier is an auto generated Go binding around an Ethereum contract.
type VaultExploitVerifier struct {
	VaultExploitVerifierCaller     // Read-only binding to the contract
	VaultExploitVerifierTransactor // Write-only binding to the contract
	VaultExploitVerifierFilterer   // Log filterer for contract events
}

// VaultExploitVerifierCaller is an auto generated read-only Go binding around an Ethereum contract.
type VaultExploitVerifierCaller struct {
	contract *bind.BoundContract // Generic contract wrapper for the low level calls
}

// VaultExploitVerifierTransactor is an auto generated write-only Go binding around an Ethereum contract.
type VaultExploitVerifierTransactor struct {
	contract *bind.BoundContract // Generic contract wrapper for the low level calls
}

// VaultExploitVerifierFilterer is an auto generated log filtering Go binding around an Ethereum contract events.
type VaultExploitVerifierFilterer struct {
	contract *bind.BoundContract // Generic contract wrapper for the low level calls
}

// VaultExploitVerifierSession is an auto generated Go binding around an Ethereum contract,
// with pre-set call and transact options.
type VaultExploitVerifierSession struct {
	Contract     *VaultExploitVerifier // Generic contract binding to set the session for
	CallOpts     bind.CallOpts         // Call options to use throughout this session
	TransactOpts bind.TransactOpts     // Transaction auth options to use throughout this session
}

// VaultExploitVerifierCallerSession is an auto generated read-only Go binding around an Ethereum contract,
// with pre-set call options.
type VaultExploitVerifierCallerSession struct {
	Contract *VaultExploitVerifierCaller // Generic contract caller binding to set the session for
	CallOpts bind.CallOpts               // Call options to use throughout this session
}

// VaultExploitVerifierTransactorSession is an auto generated write-only Go binding around an Ethereum contract,
// with pre-set transact options.
type VaultExploitVerifierTransactorSession struct {
	Contract     *VaultExploitVerifierTransactor // Generic contract transactor binding to set the session for
	TransactOpts bind.TransactOpts               // Transaction auth options to use throughout this session
}

// VaultExploitVerifierRaw is an auto generated low-level Go binding around an Ethereum contract.
type VaultExploitVerifierRaw struct {
	Contract *VaultExploitVerifier // Generic contract binding to access the raw methods on
}

// VaultExploitVerifierCallerRaw is an auto generated low-level read-only Go binding around an Ethereum contract.
type VaultExploitVerifierCallerRaw struct {
	Contract *VaultExploitVerifierCaller // Generic read-only contract binding to access the raw methods on
}

// VaultExploitVerifierTransactorRaw is an auto generated low-level write-only Go binding around an Ethereum contract.
type VaultExploitVerifierTransactorRaw struct {
	Contract *VaultExploitVerifierTransactor // Generic write-only contract binding to access the raw methods on
}

// NewVaultExploitVerifier creates a new instance of VaultExploitVerifier, bound to a specific deployed contract.
func NewVaultExploitVerifier(address common.Address, backend bind.ContractBackend) (*VaultExploitVerifier, error) {
	contract, err := bindVaultExploitVerifier(address, backend, backend, backend)
	if err != nil {
		return nil, err
	}
	return &VaultExploitVerifier{VaultExploitVerifierCaller: VaultExploitVerifierCaller{contract: contract}, VaultExploitVerifierTransactor: VaultExploitVerifierTransactor{contract: contract}, VaultExploitVerifierFilterer: VaultExploitVerifierFilterer{contract: contract}}, nil
}

// NewVaultExploitVerifierCaller creates a new read-only instance of VaultExploitVerifier, bound to a specific deployed contract.
func NewVaultExploitVerifierCaller(address common.Address, caller bind.ContractCaller) (*VaultExploitVerifierCaller, error) {
	contract, err := bindVaultExploitVerifier(address, caller, nil, nil)
	if err != nil {
		return nil, err
	}
	return &VaultExploitVerifierCaller{contract: contract}, nil
}

// NewVaultExploitVerifierTransactor creates a new write-only instance of VaultExploitVerifier, bound to a specific deployed contract.
func NewVaultExploitVerifierTransactor(address common.Address, transactor bind.ContractTransactor) (*VaultExploitVerifierTransactor, error) {
	contract, err := bindVaultExploitVerifier(address, nil, transactor, nil)
	if err != nil {
		return nil, err
	}
	return &VaultExploitVerifierTransactor{contract: contract}, nil
}

// NewVaultExploitVerifierFilterer creates a new log filterer instance of VaultExploitVerifier, bound to a specific deployed contract.
func NewVaultExploitVerifierFilterer(address common.Address, filterer bind.ContractFilterer) (*VaultExploitVerifierFilterer, error) {
	contract, err := bindVaultExploitVerifier(address, nil, nil, filterer)
	if err != nil {
		return nil, err
	}
	return &VaultExploitVerifierFilterer{contract: contract}, nil
}

// bindVaultExploitVerifier binds a generic wrapper to an already deployed contract.
func bindVaultExploitVerifier(address common.Address, caller bind.ContractCaller, transactor bind.ContractTransactor, filterer bind.ContractFilterer) (*bind.BoundContract, error) {
	parsed, err := VaultExploitVerifierMetaData.GetAbi()
	if err != nil {
		return nil, err
	}
	return bind.NewBoundContract(address, *parsed, caller, transactor, filterer), nil
}

// Call invokes the (constant) contract method with params as input values and
// sets the output to result. The result type might be a single field for simple
// returns, a slice of interfaces for anonymous returns and a struct for named
// returns.
func (_VaultExploitVerifier *VaultExploitVerifierRaw) Call(opts *bind.CallOpts, result *[]interface{}, method string, params ...interface{}) error {
	return _VaultExploitVerifier.Contract.VaultExploitVerifierCaller.contract.Call(opts, result, method, params...)
}

// Transfer initiates a plain transaction to move funds to the contract, calling
// its default method if one is available.
func (_VaultExploitVerifier *VaultExploitVerifierRaw) Transfer(opts *bind.TransactOpts) (*types.Transaction, error) {
	return _VaultExploitVerifier.Contract.VaultExploitVerifierTransactor.contract.Transfer(opts)
}

// Transact invokes the (paid) contract method with params as input values.
func (_VaultExploitVerifier *VaultExploitVerifierRaw) Transact(opts *bind.TransactOpts, method string, params ...interface{}) (*types.Transaction, error) {
	return _VaultExploitVerifier.Contract.VaultExploitVerifierTransactor.contract.Transact(opts, method, params...)
}

// Call invokes the (constant) contract method with params as input values and
// sets the output to result. The result type might be a single field for simple
// returns, a slice of interfaces for anonymous returns and a struct for named
// returns.
func (_VaultExploitVerifier *VaultExploitVerifierCallerRaw) Call(opts *bind.CallOpts, result *[]interface{}, method string, params ...interface{}) error {
	return _VaultExploitVerifier.Contract.contract.Call(opts, result, method, params...)
}

// Transfer initiates a plain transaction to move funds to the contract, calling
// its default method if one is available.
func (_VaultExploitVerifier *VaultExploitVerifierTransactorRaw) Transfer(opts *bind.TransactOpts) (*types.Transaction, error) {
	return _VaultExploitVerifier.Contract.contract.Transfer(opts)
}

// Transact invokes the (paid) contract method with params as input values.
func (_VaultExploitVerifier *VaultExploitVerifierTransactorRaw) Transact(opts *bind.TransactOpts, method string, params ...interface{}) (*types.Transaction, error) {
	return _VaultExploitVerifier.Contract.contract.Transact(opts, method, params...)
}

// EXECGAS is a free data retrieval call binding the contract method 0x9f30e905.
//
// Solidity: function EXEC_GAS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) EXECGAS(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "EXEC_GAS")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// EXECGAS is a free data retrieval call binding the contract method 0x9f30e905.
//
// Solidity: function EXEC_GAS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierSession) EXECGAS() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.EXECGAS(&_VaultExploitVerifier.CallOpts)
}

// EXECGAS is a free data retrieval call binding the contract method 0x9f30e905.
//
// Solidity: function EXEC_GAS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) EXECGAS() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.EXECGAS(&_VaultExploitVerifier.CallOpts)
}

// MAXCALLS is a free data retrieval call binding the contract method 0xb9add4b7.
//
// Solidity: function MAX_CALLS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) MAXCALLS(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "MAX_CALLS")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// MAXCALLS is a free data retrieval call binding the contract method 0xb9add4b7.
//
// Solidity: function MAX_CALLS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierSession) MAXCALLS() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.MAXCALLS(&_VaultExploitVerifier.CallOpts)
}

// MAXCALLS is a free data retrieval call binding the contract method 0xb9add4b7.
//
// Solidity: function MAX_CALLS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) MAXCALLS() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.MAXCALLS(&_VaultExploitVerifier.CallOpts)
}

// SANDBOXOVERHEADGAS is a free data retrieval call binding the contract method 0x1935afe6.
//
// Solidity: function SANDBOX_OVERHEAD_GAS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) SANDBOXOVERHEADGAS(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "SANDBOX_OVERHEAD_GAS")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// SANDBOXOVERHEADGAS is a free data retrieval call binding the contract method 0x1935afe6.
//
// Solidity: function SANDBOX_OVERHEAD_GAS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierSession) SANDBOXOVERHEADGAS() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.SANDBOXOVERHEADGAS(&_VaultExploitVerifier.CallOpts)
}

// SANDBOXOVERHEADGAS is a free data retrieval call binding the contract method 0x1935afe6.
//
// Solidity: function SANDBOX_OVERHEAD_GAS() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) SANDBOXOVERHEADGAS() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.SANDBOXOVERHEADGAS(&_VaultExploitVerifier.CallOpts)
}

// VERIFIERVERSION is a free data retrieval call binding the contract method 0xec1336e6.
//
// Solidity: function VERIFIER_VERSION() view returns(string)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) VERIFIERVERSION(opts *bind.CallOpts) (string, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "VERIFIER_VERSION")

	if err != nil {
		return *new(string), err
	}

	out0 := *abi.ConvertType(out[0], new(string)).(*string)

	return out0, err

}

// VERIFIERVERSION is a free data retrieval call binding the contract method 0xec1336e6.
//
// Solidity: function VERIFIER_VERSION() view returns(string)
func (_VaultExploitVerifier *VaultExploitVerifierSession) VERIFIERVERSION() (string, error) {
	return _VaultExploitVerifier.Contract.VERIFIERVERSION(&_VaultExploitVerifier.CallOpts)
}

// VERIFIERVERSION is a free data retrieval call binding the contract method 0xec1336e6.
//
// Solidity: function VERIFIER_VERSION() view returns(string)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) VERIFIERVERSION() (string, error) {
	return _VaultExploitVerifier.Contract.VERIFIERVERSION(&_VaultExploitVerifier.CallOpts)
}

// Coin is a free data retrieval call binding the contract method 0x11df9995.
//
// Solidity: function coin() view returns(address)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) Coin(opts *bind.CallOpts) (common.Address, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "coin")

	if err != nil {
		return *new(common.Address), err
	}

	out0 := *abi.ConvertType(out[0], new(common.Address)).(*common.Address)

	return out0, err

}

// Coin is a free data retrieval call binding the contract method 0x11df9995.
//
// Solidity: function coin() view returns(address)
func (_VaultExploitVerifier *VaultExploitVerifierSession) Coin() (common.Address, error) {
	return _VaultExploitVerifier.Contract.Coin(&_VaultExploitVerifier.CallOpts)
}

// Coin is a free data retrieval call binding the contract method 0x11df9995.
//
// Solidity: function coin() view returns(address)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) Coin() (common.Address, error) {
	return _VaultExploitVerifier.Contract.Coin(&_VaultExploitVerifier.CallOpts)
}

// Factory is a free data retrieval call binding the contract method 0xc45a0155.
//
// Solidity: function factory() view returns(address)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) Factory(opts *bind.CallOpts) (common.Address, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "factory")

	if err != nil {
		return *new(common.Address), err
	}

	out0 := *abi.ConvertType(out[0], new(common.Address)).(*common.Address)

	return out0, err

}

// Factory is a free data retrieval call binding the contract method 0xc45a0155.
//
// Solidity: function factory() view returns(address)
func (_VaultExploitVerifier *VaultExploitVerifierSession) Factory() (common.Address, error) {
	return _VaultExploitVerifier.Contract.Factory(&_VaultExploitVerifier.CallOpts)
}

// Factory is a free data retrieval call binding the contract method 0xc45a0155.
//
// Solidity: function factory() view returns(address)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) Factory() (common.Address, error) {
	return _VaultExploitVerifier.Contract.Factory(&_VaultExploitVerifier.CallOpts)
}

// Floor is a free data retrieval call binding the contract method 0x40695363.
//
// Solidity: function floor() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) Floor(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "floor")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// Floor is a free data retrieval call binding the contract method 0x40695363.
//
// Solidity: function floor() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierSession) Floor() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.Floor(&_VaultExploitVerifier.CallOpts)
}

// Floor is a free data retrieval call binding the contract method 0x40695363.
//
// Solidity: function floor() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) Floor() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.Floor(&_VaultExploitVerifier.CallOpts)
}

// FloorBps is a free data retrieval call binding the contract method 0xdc10ac15.
//
// Solidity: function floorBps() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) FloorBps(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "floorBps")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// FloorBps is a free data retrieval call binding the contract method 0xdc10ac15.
//
// Solidity: function floorBps() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierSession) FloorBps() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.FloorBps(&_VaultExploitVerifier.CallOpts)
}

// FloorBps is a free data retrieval call binding the contract method 0xdc10ac15.
//
// Solidity: function floorBps() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) FloorBps() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.FloorBps(&_VaultExploitVerifier.CallOpts)
}

// InvariantId is a free data retrieval call binding the contract method 0x80949e6d.
//
// Solidity: function invariantId() view returns(bytes32)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) InvariantId(opts *bind.CallOpts) ([32]byte, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "invariantId")

	if err != nil {
		return *new([32]byte), err
	}

	out0 := *abi.ConvertType(out[0], new([32]byte)).(*[32]byte)

	return out0, err

}

// InvariantId is a free data retrieval call binding the contract method 0x80949e6d.
//
// Solidity: function invariantId() view returns(bytes32)
func (_VaultExploitVerifier *VaultExploitVerifierSession) InvariantId() ([32]byte, error) {
	return _VaultExploitVerifier.Contract.InvariantId(&_VaultExploitVerifier.CallOpts)
}

// InvariantId is a free data retrieval call binding the contract method 0x80949e6d.
//
// Solidity: function invariantId() view returns(bytes32)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) InvariantId() ([32]byte, error) {
	return _VaultExploitVerifier.Contract.InvariantId(&_VaultExploitVerifier.CallOpts)
}

// SandboxFunding is a free data retrieval call binding the contract method 0x47071e62.
//
// Solidity: function sandboxFunding() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) SandboxFunding(opts *bind.CallOpts) (*big.Int, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "sandboxFunding")

	if err != nil {
		return *new(*big.Int), err
	}

	out0 := *abi.ConvertType(out[0], new(*big.Int)).(**big.Int)

	return out0, err

}

// SandboxFunding is a free data retrieval call binding the contract method 0x47071e62.
//
// Solidity: function sandboxFunding() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierSession) SandboxFunding() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.SandboxFunding(&_VaultExploitVerifier.CallOpts)
}

// SandboxFunding is a free data retrieval call binding the contract method 0x47071e62.
//
// Solidity: function sandboxFunding() view returns(uint256)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) SandboxFunding() (*big.Int, error) {
	return _VaultExploitVerifier.Contract.SandboxFunding(&_VaultExploitVerifier.CallOpts)
}

// VerifierVersion is a free data retrieval call binding the contract method 0xa3f966a9.
//
// Solidity: function verifierVersion() pure returns(string)
func (_VaultExploitVerifier *VaultExploitVerifierCaller) VerifierVersion(opts *bind.CallOpts) (string, error) {
	var out []interface{}
	err := _VaultExploitVerifier.contract.Call(opts, &out, "verifierVersion")

	if err != nil {
		return *new(string), err
	}

	out0 := *abi.ConvertType(out[0], new(string)).(*string)

	return out0, err

}

// VerifierVersion is a free data retrieval call binding the contract method 0xa3f966a9.
//
// Solidity: function verifierVersion() pure returns(string)
func (_VaultExploitVerifier *VaultExploitVerifierSession) VerifierVersion() (string, error) {
	return _VaultExploitVerifier.Contract.VerifierVersion(&_VaultExploitVerifier.CallOpts)
}

// VerifierVersion is a free data retrieval call binding the contract method 0xa3f966a9.
//
// Solidity: function verifierVersion() pure returns(string)
func (_VaultExploitVerifier *VaultExploitVerifierCallerSession) VerifierVersion() (string, error) {
	return _VaultExploitVerifier.Contract.VerifierVersion(&_VaultExploitVerifier.CallOpts)
}

// Verify is a paid mutator transaction binding the contract method 0xd010a3f6.
//
// Solidity: function verify((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes evidence) returns(bool passed)
func (_VaultExploitVerifier *VaultExploitVerifierTransactor) Verify(opts *bind.TransactOpts, policy Proof402TypesPolicy, evidence []byte) (*types.Transaction, error) {
	return _VaultExploitVerifier.contract.Transact(opts, "verify", policy, evidence)
}

// Verify is a paid mutator transaction binding the contract method 0xd010a3f6.
//
// Solidity: function verify((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes evidence) returns(bool passed)
func (_VaultExploitVerifier *VaultExploitVerifierSession) Verify(policy Proof402TypesPolicy, evidence []byte) (*types.Transaction, error) {
	return _VaultExploitVerifier.Contract.Verify(&_VaultExploitVerifier.TransactOpts, policy, evidence)
}

// Verify is a paid mutator transaction binding the contract method 0xd010a3f6.
//
// Solidity: function verify((uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256) policy, bytes evidence) returns(bool passed)
func (_VaultExploitVerifier *VaultExploitVerifierTransactorSession) Verify(policy Proof402TypesPolicy, evidence []byte) (*types.Transaction, error) {
	return _VaultExploitVerifier.Contract.Verify(&_VaultExploitVerifier.TransactOpts, policy, evidence)
}

// VaultExploitVerifierSandboxAttemptIterator is returned from FilterSandboxAttempt and is used to iterate over the raw logs and unpacked data for SandboxAttempt events raised by the VaultExploitVerifier contract.
type VaultExploitVerifierSandboxAttemptIterator struct {
	Event *VaultExploitVerifierSandboxAttempt // Event containing the contract specifics and raw log

	contract *bind.BoundContract // Generic contract to use for unpacking event data
	event    string              // Event name to use for unpacking event data

	logs chan types.Log        // Log channel receiving the found contract events
	sub  ethereum.Subscription // Subscription for errors, completion and termination
	done bool                  // Whether the subscription completed delivering logs
	fail error                 // Occurred error to stop iteration
}

// Next advances the iterator to the subsequent event, returning whether there
// are any more events found. In case of a retrieval or parsing error, false is
// returned and Error() can be queried for the exact failure.
func (it *VaultExploitVerifierSandboxAttemptIterator) Next() bool {
	// If the iterator failed, stop iterating
	if it.fail != nil {
		return false
	}
	// If the iterator completed, deliver directly whatever's available
	if it.done {
		select {
		case log := <-it.logs:
			it.Event = new(VaultExploitVerifierSandboxAttempt)
			if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
				it.fail = err
				return false
			}
			it.Event.Raw = log
			return true

		default:
			return false
		}
	}
	// Iterator still in progress, wait for either a data or an error event
	select {
	case log := <-it.logs:
		it.Event = new(VaultExploitVerifierSandboxAttempt)
		if err := it.contract.UnpackLog(it.Event, it.event, log); err != nil {
			it.fail = err
			return false
		}
		it.Event.Raw = log
		return true

	case err := <-it.sub.Err():
		it.done = true
		it.fail = err
		return it.Next()
	}
}

// Error returns any retrieval or parsing error occurred during filtering.
func (it *VaultExploitVerifierSandboxAttemptIterator) Error() error {
	return it.fail
}

// Close terminates the iteration process, releasing any pending underlying
// resources.
func (it *VaultExploitVerifierSandboxAttemptIterator) Close() error {
	it.sub.Unsubscribe()
	return nil
}

// VaultExploitVerifierSandboxAttempt represents a SandboxAttempt event raised by the VaultExploitVerifier contract.
type VaultExploitVerifierSandboxAttempt struct {
	Adjudicator common.Address
	Sandbox     common.Address
	PreBalance  *big.Int
	PostBalance *big.Int
	Passed      bool
	Raw         types.Log // Blockchain specific contextual infos
}

// FilterSandboxAttempt is a free log retrieval operation binding the contract event 0xc20e6f9b3ec4c2169d3f853e0ff29e5b2a3f97384736e92ae4367f1f6b7223b4.
//
// Solidity: event SandboxAttempt(address indexed adjudicator, address indexed sandbox, uint256 preBalance, uint256 postBalance, bool passed)
func (_VaultExploitVerifier *VaultExploitVerifierFilterer) FilterSandboxAttempt(opts *bind.FilterOpts, adjudicator []common.Address, sandbox []common.Address) (*VaultExploitVerifierSandboxAttemptIterator, error) {

	var adjudicatorRule []interface{}
	for _, adjudicatorItem := range adjudicator {
		adjudicatorRule = append(adjudicatorRule, adjudicatorItem)
	}
	var sandboxRule []interface{}
	for _, sandboxItem := range sandbox {
		sandboxRule = append(sandboxRule, sandboxItem)
	}

	logs, sub, err := _VaultExploitVerifier.contract.FilterLogs(opts, "SandboxAttempt", adjudicatorRule, sandboxRule)
	if err != nil {
		return nil, err
	}
	return &VaultExploitVerifierSandboxAttemptIterator{contract: _VaultExploitVerifier.contract, event: "SandboxAttempt", logs: logs, sub: sub}, nil
}

// WatchSandboxAttempt is a free log subscription operation binding the contract event 0xc20e6f9b3ec4c2169d3f853e0ff29e5b2a3f97384736e92ae4367f1f6b7223b4.
//
// Solidity: event SandboxAttempt(address indexed adjudicator, address indexed sandbox, uint256 preBalance, uint256 postBalance, bool passed)
func (_VaultExploitVerifier *VaultExploitVerifierFilterer) WatchSandboxAttempt(opts *bind.WatchOpts, sink chan<- *VaultExploitVerifierSandboxAttempt, adjudicator []common.Address, sandbox []common.Address) (event.Subscription, error) {

	var adjudicatorRule []interface{}
	for _, adjudicatorItem := range adjudicator {
		adjudicatorRule = append(adjudicatorRule, adjudicatorItem)
	}
	var sandboxRule []interface{}
	for _, sandboxItem := range sandbox {
		sandboxRule = append(sandboxRule, sandboxItem)
	}

	logs, sub, err := _VaultExploitVerifier.contract.WatchLogs(opts, "SandboxAttempt", adjudicatorRule, sandboxRule)
	if err != nil {
		return nil, err
	}
	return event.NewSubscription(func(quit <-chan struct{}) error {
		defer sub.Unsubscribe()
		for {
			select {
			case log := <-logs:
				// New log arrived, parse the event and forward to the user
				event := new(VaultExploitVerifierSandboxAttempt)
				if err := _VaultExploitVerifier.contract.UnpackLog(event, "SandboxAttempt", log); err != nil {
					// If the signature doesn't match, skip this log.
					if errors.Is(err, bind.ErrEventSignatureMismatch) {
						continue
					}
					return err
				}
				event.Raw = log

				select {
				case sink <- event:
				case err := <-sub.Err():
					return err
				case <-quit:
					return nil
				}
			case err := <-sub.Err():
				return err
			case <-quit:
				return nil
			}
		}
	}), nil
}

// ParseSandboxAttempt is a log parse operation binding the contract event 0xc20e6f9b3ec4c2169d3f853e0ff29e5b2a3f97384736e92ae4367f1f6b7223b4.
//
// Solidity: event SandboxAttempt(address indexed adjudicator, address indexed sandbox, uint256 preBalance, uint256 postBalance, bool passed)
func (_VaultExploitVerifier *VaultExploitVerifierFilterer) ParseSandboxAttempt(log types.Log) (*VaultExploitVerifierSandboxAttempt, error) {
	event := new(VaultExploitVerifierSandboxAttempt)
	if err := _VaultExploitVerifier.contract.UnpackLog(event, "SandboxAttempt", log); err != nil {
		return nil, err
	}
	event.Raw = log
	return event, nil
}
